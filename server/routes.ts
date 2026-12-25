import crypto from 'node:crypto';
import { Router, type NextFunction, type Request, type Response } from 'express';
import type { Pool, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { getMariaPool, parseJsonArray } from './db.ts';
import { registerBackupRoutes } from './backupRoutes.ts';
import {
  isSmtpConfigured,
  sendPasswordResetEmail,
  sendSdWithdrawalReminderEmail,
} from './mailer.ts';
import {
  clearSessionCookie,
  hashPassword,
  requireAuth,
  setSessionCookie,
  sign2faChallengeToken,
  signAuthToken,
  verify2faChallengeToken,
  verifyPassword,
  type AuthedRequest,
} from './auth.ts';
import { buildOtpAuthUri, generateTotpSecret, verifyTotpCode } from './totp.ts';
import {
  BLUEPRINT_LIMITS,
  DEFAULT_BILL_PROFILE,
  calculateSecurityAmount,
  clampString,
  computeApdclBillCalculation,
  computeInvoiceLineItem,
  computeInvoiceTotals,
  computeProjectBillLineItem,
  computeProjectBillTotals,
  computeVendorPurchaseFromTotal,
  computeVendorPurchaseGst,
  deriveVendorPurchaseBreakdown,
  isValidDateStr,
  isValidOptionalDateStr,
  sanitizeProjectExpenseVendorAllocations,
  toNonNegNumber,
} from '../src/lib/validation.ts';
import {
  formatCurrency,
  formatDisplayDate,
  numberToIndianRupeesWords,
  todayIsoDate,
} from '../src/lib/format.ts';
import { coerceCircleName, computeSdWithdrawalReminder } from '../src/lib/sdReminder.ts';
import {
  filterOperationsByAllowedClients,
  filterOperationsByOperatorAssignments,
  isClientRestrictedOperator,
  matchesOperatorBankTransaction,
  normalizeAllowedBorrowers,
  normalizeAllowedClients,
  normalizeBankTxOperatorIds,
  normalizeBankTxOperatorNames,
  normalizeCustomLoanClientNames,
  normalizeOperatorIds,
  normalizeOperatorNames,
} from '../src/lib/clientAccess.ts';
import { isValidPhotoDataUrl } from '../src/lib/avatarImage.ts';
import type {
  BalancePaymentEntry,
  BankAccount,
  BankAccountStatus,
  BankAccountType,
  BankTransaction,
  BankTxType,
  CurrencyCode,
  EarnestMoney,
  EarnestMoneyStatus,
  FirmDocument,
  GstPayment,
  GstTdsReceipt,
  IncomeTaxRecord,
  IncomeTaxRecordType,
  InventoryItem,
  Invoice,
  InvoiceGstHoldStatus,
  InvoiceItem,
  InvoiceStatus,
  LabourCessRecord,
  LabourCessRecordType,
  LabourPayment,
  Loan,
  LoanExpense,
  LoanExpenseType,
  LoanPaymentMode,
  LoanRepaymentEntry,
  LoanStatus,
  PaymentMode,
  PettyCashEntry,
  PettyCashEntryType,
  ProjectBill,
  ProjectBillItem,
  ProjectExpense,
  ProjectExpensePaymentMode,
  ProjectExpenseStatus,
  PurchaseOrder,
  PurchaseOrderStatus,
  SecurityDeposit,
  SecurityDepositStatus,
  UserRole,
  Vendor,
  VendorTransaction,
  VendorTxType,
  WorkOrder,
  WorkOrderStatus,
  WorkspaceMember,
  WorkspaceProfile,
} from '../src/types/domain.ts';

function makeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now()}_${rand}`;
}

function asyncHandler(
  fn: (req: AuthedRequest, res: Response, next: NextFunction) => Promise<void>,
) {
  return (req: Request, res: Response, next: NextFunction) => {
    void fn(req as AuthedRequest, res, next).catch(next);
  };
}

function coerceLoanPaymentMode(val: unknown): PaymentMode {
  return BLUEPRINT_LIMITS.Loan.paymentModes.includes(val as PaymentMode)
    ? (val as PaymentMode)
    : 'Bank Transfer';
}

function coercePaymentMode(val: unknown, fallback: PaymentMode = 'Bank Transfer'): PaymentMode {
  return BLUEPRINT_LIMITS.LabourPayment.paymentModes.includes(val as PaymentMode)
    ? (val as PaymentMode)
    : fallback;
}

function coerceProjectExpensePaymentMode(val: unknown): ProjectExpensePaymentMode {
  return BLUEPRINT_LIMITS.ProjectExpense.paymentModes.includes(val as ProjectExpensePaymentMode)
    ? (val as ProjectExpensePaymentMode)
    : 'Bank Transfer';
}

function coerceUserRole(val: unknown): UserRole {
  return val === 'Operator' ? 'Operator' : 'Administrator';
}

function coerceProjectExpenseStatus(val: unknown): ProjectExpenseStatus {
  return val === 'Unpaid' ? 'Unpaid' : 'Paid';
}

function sanitizeBalancePayments(
  rawEntries: BalancePaymentEntry[],
  maxBalancePayable: number,
): {
  balancePayments: BalancePaymentEntry[];
  balancePaidAmount: number;
  balancePaymentDate: string;
  balanceVoucherNo: string;
} {
  if (rawEntries.length > BLUEPRINT_LIMITS.LabourPayment.maxBalancePayments) {
    throw Object.assign(
      new Error(
        `At most ${BLUEPRINT_LIMITS.LabourPayment.maxBalancePayments} balance payment entries are allowed per record.`,
      ),
      { status: 400 },
    );
  }
  const balancePayments: BalancePaymentEntry[] = [];
  for (const entry of rawEntries) {
    const amount = toNonNegNumber(entry.amount);
    if (amount <= 0) {
      throw Object.assign(
        new Error('Each balance payment amount must be greater than zero.'),
        { status: 400 },
      );
    }
    if (!isValidDateStr(String(entry.paymentDate || ''))) {
      throw Object.assign(
        new Error('Each balance payment must have a valid YYYY-MM-DD date.'),
        { status: 400 },
      );
    }
    const bankAccountId = clampString(String(entry.bankAccountId || ''), 128);
    const bankAccountName = bankAccountId
      ? clampString(String(entry.bankAccountName || ''), 160)
      : '';
    balancePayments.push({
      amount,
      paymentDate: String(entry.paymentDate),
      voucherNo: clampString(
        String(entry.voucherNo || ''),
        BLUEPRINT_LIMITS.LabourPayment.balanceVoucherNo.maxLength,
      ),
      ...(entry.paymentMode ? { paymentMode: coercePaymentMode(entry.paymentMode) } : {}),
      ...(bankAccountId ? { bankAccountId, bankAccountName } : {}),
    });
  }
  const balancePaidAmount =
    Math.round(balancePayments.reduce((sum, e) => sum + e.amount, 0) * 100) / 100;
  if (balancePaidAmount > maxBalancePayable + 0.001) {
    throw Object.assign(new Error('Total balance payments cannot exceed remaining balance.'), {
      status: 400,
    });
  }
  const clampedBalancePaid = Math.min(maxBalancePayable, balancePaidAmount);
  const balancePaymentDate =
    balancePayments.length > 0 ? balancePayments[balancePayments.length - 1].paymentDate : '';
  const balanceVoucherNo = clampString(
    balancePayments
      .map((e) => e.voucherNo)
      .filter(Boolean)
      .join(', '),
    BLUEPRINT_LIMITS.LabourPayment.balanceVoucherNo.maxLength,
  );
  return {
    balancePayments,
    balancePaidAmount: clampedBalancePaid,
    balancePaymentDate,
    balanceVoucherNo,
  };
}

function sanitizeLoanRepayments(
  rawEntries: LoanRepaymentEntry[],
  loanAmount: number,
): {
  repayments: LoanRepaymentEntry[];
  paidAmount: number;
  paidDate: string;
  paymentMode: LoanPaymentMode;
  status: LoanStatus;
} {
  if (rawEntries.length > BLUEPRINT_LIMITS.Loan.maxRepayments) {
    throw Object.assign(
      new Error(`At most ${BLUEPRINT_LIMITS.Loan.maxRepayments} repayment entries are allowed per loan.`),
      { status: 400 },
    );
  }
  const repayments: LoanRepaymentEntry[] = [];
  for (const entry of rawEntries) {
    const amount = toNonNegNumber(entry.amount);
    if (amount <= 0) {
      throw Object.assign(new Error('Each Amount Paid Back must be greater than zero.'), {
        status: 400,
      });
    }
    if (!isValidDateStr(String(entry.paidDate || ''))) {
      throw Object.assign(
        new Error('Each Date Loan Amount Paid must be a valid YYYY-MM-DD date.'),
        { status: 400 },
      );
    }
    const bankAccountId = clampString(String(entry.bankAccountId || ''), 128);
    const bankAccountName = bankAccountId
      ? clampString(String(entry.bankAccountName || ''), 160)
      : '';
    repayments.push({
      amount,
      paidDate: String(entry.paidDate),
      paymentMode: coerceLoanPaymentMode(entry.paymentMode),
      ...(bankAccountId ? { bankAccountId, bankAccountName } : {}),
    });
  }
  const paidSum = Math.round(repayments.reduce((s, r) => s + r.amount, 0) * 100) / 100;
  if (paidSum > loanAmount + 0.001) {
    throw Object.assign(
      new Error('Total Amount Paid Back cannot exceed the total Loan Amount.'),
      { status: 400 },
    );
  }
  const paidAmount = Math.min(loanAmount, paidSum);
  const paidDate = repayments.length > 0 ? repayments[repayments.length - 1].paidDate : '';
  const paymentMode =
    repayments.length > 0 ? repayments[repayments.length - 1].paymentMode : 'Bank Transfer';
  const status: LoanStatus =
    paidAmount <= 0 ? 'Pending' : paidAmount >= loanAmount ? 'Paid' : 'Partially Paid';
  return { repayments, paidAmount, paidDate, paymentMode, status };
}

function buildSanitizedInvoiceFields(input: Record<string, unknown>) {
  const invoiceNo = clampString(
    String(input.invoiceNo ?? ''),
    BLUEPRINT_LIMITS.Invoice.invoiceNo.maxLength,
  );
  if (!invoiceNo) throw Object.assign(new Error('Invoice No is required.'), { status: 400 });
  const invoiceDate = String(input.invoiceDate ?? '');
  if (!isValidDateStr(invoiceDate)) {
    throw Object.assign(new Error('Valid Invoice Date is required.'), { status: 400 });
  }
  const supplierName = clampString(
    String(input.supplierName ?? ''),
    BLUEPRINT_LIMITS.Invoice.supplierName.maxLength,
  );
  if (!supplierName) throw Object.assign(new Error('Supplier Name is required.'), { status: 400 });
  const billedToName = clampString(
    String(input.billedToName ?? ''),
    BLUEPRINT_LIMITS.Invoice.billedToName.maxLength,
  );
  if (!billedToName) {
    throw Object.assign(new Error('Billed To Name is required.'), { status: 400 });
  }

  const buyersOrderDate = String(input.buyersOrderDate ?? '');
  const receiptVoucherDate = String(input.receiptVoucherDate ?? '');
  const dateOfCompletion = String(input.dateOfCompletion ?? '');
  const poDate = String(input.poDate ?? '');
  const optionalDates: [string, string][] = [
    ["Buyer's Order Date", buyersOrderDate],
    ['Receipt Voucher Date', receiptVoucherDate],
    ['Date of Completion', dateOfCompletion],
    ['P.O Date', poDate],
  ];
  for (const [label, val] of optionalDates) {
    if (!isValidOptionalDateStr(val)) {
      throw Object.assign(
        new Error(`${label} must be a valid YYYY-MM-DD date or left blank.`),
        { status: 400 },
      );
    }
  }

  const rawItems = Array.isArray(input.items) ? input.items : [];
  const sanitizedItems = rawItems
    .slice(0, BLUEPRINT_LIMITS.Invoice.maxItems)
    .map((raw) => {
      const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
      return computeInvoiceLineItem({
        description: String(r.description ?? ''),
        sac: String(r.sac ?? ''),
        taxableAmount: typeof r.taxableAmount === 'number' || typeof r.taxableAmount === 'string' ? r.taxableAmount : 0,
        cgstRate: typeof r.cgstRate === 'number' || typeof r.cgstRate === 'string' ? r.cgstRate : 0,
        sgstRate: typeof r.sgstRate === 'number' || typeof r.sgstRate === 'string' ? r.sgstRate : 0,
      });
    })
    .filter((item) => item.description.length > 0);

  if (sanitizedItems.length === 0) {
    throw Object.assign(
      new Error('At least one service line item with a description is required.'),
      { status: 400 },
    );
  }

  const totals = computeInvoiceTotals(sanitizedItems);
  const autoWords = numberToIndianRupeesWords(totals.roundedOffTotal);
  const rawWords = String(input.amountInWords ?? '');
  const amountInWords = clampString(
    rawWords.trim().length > 0 ? rawWords : autoWords,
    BLUEPRINT_LIMITS.Invoice.amountInWords.maxLength,
  );

  const workOrderId = clampString(String(input.workOrderId ?? ''), BLUEPRINT_LIMITS.id.maxLength);
  const workOrderNo = workOrderId
    ? clampString(String(input.workOrderNo ?? ''), BLUEPRINT_LIMITS.Invoice.workOrderNo.maxLength)
    : '';
  const status = BLUEPRINT_LIMITS.Invoice.statuses.includes(input.status as InvoiceStatus)
    ? (input.status as InvoiceStatus)
    : 'Draft';
  const calc = computeApdclBillCalculation({
    totalTaxableAmount: totals.totalTaxableAmount,
    totalCgstAmount: totals.totalCgstAmount,
    totalSgstAmount: totals.totalSgstAmount,
    totalAmount: totals.roundedOffTotal,
  });
  const requestedHoldStatus = String(input.gstHoldStatus ?? '');
  const gstHoldStatus: InvoiceGstHoldStatus =
    status === 'Cancelled'
      ? 'None'
      : requestedHoldStatus === 'Held' || requestedHoldStatus === 'Released'
        ? (requestedHoldStatus as InvoiceGstHoldStatus)
        : status === 'Paid' && calc.gstOnHoldAmount > 0
          ? 'Held'
          : 'None';
  const gstHoldAmount =
    status === 'Cancelled' || gstHoldStatus === 'None' ? 0 : calc.gstOnHoldAmount;
  const rawReleasedDate = String(input.gstReleasedDate ?? '');
  const gstReleasedDate =
    status === 'Paid' && gstHoldStatus === 'Released' && isValidDateStr(rawReleasedDate)
      ? rawReleasedDate
      : '';
  const gstReleasedBankAccountId =
    status === 'Paid' && gstHoldStatus === 'Released'
      ? clampString(String(input.gstReleasedBankAccountId ?? ''), BLUEPRINT_LIMITS.id.maxLength)
      : '';
  const gstReleasedBankName =
    status === 'Paid' && gstHoldStatus === 'Released' && gstReleasedBankAccountId
      ? clampString(String(input.gstReleasedBankName ?? ''), 160)
      : '';

  return {
    workOrderId,
    workOrderNo,
    invoiceNo,
    invoiceDate,
    supplierName,
    supplierAddress: clampString(
      String(input.supplierAddress ?? ''),
      BLUEPRINT_LIMITS.Invoice.supplierAddress.maxLength,
    ),
    supplierGstin: clampString(
      String(input.supplierGstin ?? '').toUpperCase(),
      BLUEPRINT_LIMITS.Invoice.supplierGstin.maxLength,
    ),
    supplierPan: clampString(
      String(input.supplierPan ?? '').toUpperCase(),
      BLUEPRINT_LIMITS.Invoice.supplierPan.maxLength,
    ),
    supplierState: clampString(
      String(input.supplierState ?? ''),
      BLUEPRINT_LIMITS.Invoice.supplierState.maxLength,
    ),
    supplierStateCode: clampString(
      String(input.supplierStateCode ?? ''),
      BLUEPRINT_LIMITS.Invoice.supplierStateCode.maxLength,
    ),
    supplierContact: clampString(
      String(input.supplierContact ?? ''),
      BLUEPRINT_LIMITS.Invoice.supplierContact.maxLength,
    ),
    billedToName,
    billedToAddress: clampString(
      String(input.billedToAddress ?? ''),
      BLUEPRINT_LIMITS.Invoice.billedToAddress.maxLength,
    ),
    billedToGstin: clampString(
      String(input.billedToGstin ?? '').toUpperCase(),
      BLUEPRINT_LIMITS.Invoice.billedToGstin.maxLength,
    ),
    billedToPan: clampString(
      String(input.billedToPan ?? '').toUpperCase(),
      BLUEPRINT_LIMITS.Invoice.billedToPan.maxLength,
    ),
    buyersOrderNo: clampString(
      String(input.buyersOrderNo ?? ''),
      BLUEPRINT_LIMITS.Invoice.buyersOrderNo.maxLength,
    ),
    buyersOrderDate,
    mbNo: clampString(String(input.mbNo ?? ''), BLUEPRINT_LIMITS.Invoice.mbNo.maxLength),
    pageNo: clampString(String(input.pageNo ?? ''), BLUEPRINT_LIMITS.Invoice.pageNo.maxLength),
    receiptVoucherNo: clampString(
      String(input.receiptVoucherNo ?? ''),
      BLUEPRINT_LIMITS.Invoice.receiptVoucherNo.maxLength,
    ),
    receiptVoucherDate,
    dateOfCompletion,
    poNo: clampString(String(input.poNo ?? ''), BLUEPRINT_LIMITS.Invoice.poNo.maxLength),
    poDate,
    items: sanitizedItems,
    totalTaxableAmount: totals.totalTaxableAmount,
    totalCgstAmount: totals.totalCgstAmount,
    totalSgstAmount: totals.totalSgstAmount,
    totalInvoiceValue: totals.totalInvoiceValue,
    roundedOffTotal: totals.roundedOffTotal,
    amountInWords,
    bankName: clampString(String(input.bankName ?? ''), BLUEPRINT_LIMITS.Invoice.bankName.maxLength),
    bankAccountNo: clampString(
      String(input.bankAccountNo ?? ''),
      BLUEPRINT_LIMITS.Invoice.bankAccountNo.maxLength,
    ),
    bankIfsc: clampString(
      String(input.bankIfsc ?? '').toUpperCase(),
      BLUEPRINT_LIMITS.Invoice.bankIfsc.maxLength,
    ),
    jurisdictionNote: clampString(
      String(input.jurisdictionNote ?? ''),
      BLUEPRINT_LIMITS.Invoice.jurisdictionNote.maxLength,
    ),
    certificationNote: clampString(
      String(input.certificationNote ?? ''),
      BLUEPRINT_LIMITS.Invoice.certificationNote.maxLength,
    ),
    status,
    gstHoldStatus,
    gstHoldAmount,
    gstReleasedDate,
    gstReleasedBankAccountId,
    gstReleasedBankName,
    operatorIds: normalizeOperatorIds(input.operatorIds),
    operatorNames: normalizeOperatorNames(input.operatorNames),
  };
}

function buildSanitizedProjectBillFields(input: Record<string, unknown>) {
  const nameOfWork = clampString(
    String(input.nameOfWork ?? ''),
    BLUEPRINT_LIMITS.ProjectBill.nameOfWork.maxLength,
  );
  if (!nameOfWork) throw Object.assign(new Error('Name of Work is required.'), { status: 400 });

  const billNo = clampString(
    String(input.billNo ?? ''),
    BLUEPRINT_LIMITS.ProjectBill.billNo.maxLength,
  );
  if (!billNo) throw Object.assign(new Error('Bill No is required.'), { status: 400 });

  const rawItems = Array.isArray(input.items) ? input.items : [];
  const sanitizedItems = rawItems
    .slice(0, BLUEPRINT_LIMITS.ProjectBill.maxItems)
    .map((raw, idx) => {
      const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
      const rawSl = String(r.slNo ?? '').trim();
      return computeProjectBillLineItem({
        slNo: rawSl || String(idx + 1),
        description: String(r.description ?? ''),
        bookNo: String(r.bookNo ?? ''),
        pageNo: String(r.pageNo ?? ''),
        unit: String(r.unit ?? ''),
        qty: typeof r.qty === 'number' || typeof r.qty === 'string' ? r.qty : 0,
        supplyUnitPrice:
          typeof r.supplyUnitPrice === 'number' || typeof r.supplyUnitPrice === 'string'
            ? r.supplyUnitPrice
            : 0,
        erectionUnitPrice:
          typeof r.erectionUnitPrice === 'number' || typeof r.erectionUnitPrice === 'string'
            ? r.erectionUnitPrice
            : 0,
      });
    })
    .filter((item) => item.description.length > 0);

  if (sanitizedItems.length === 0) {
    throw Object.assign(
      new Error('At least one line item with Description of Work is required.'),
      { status: 400 },
    );
  }

  const cgstRateRaw =
    input.cgstRate !== undefined && input.cgstRate !== ''
      ? (typeof input.cgstRate === 'number' || typeof input.cgstRate === 'string'
          ? input.cgstRate
          : DEFAULT_BILL_PROFILE.defaultCgstRate)
      : DEFAULT_BILL_PROFILE.defaultCgstRate;
  const sgstRateRaw =
    input.sgstRate !== undefined && input.sgstRate !== ''
      ? (typeof input.sgstRate === 'number' || typeof input.sgstRate === 'string'
          ? input.sgstRate
          : DEFAULT_BILL_PROFILE.defaultSgstRate)
      : DEFAULT_BILL_PROFILE.defaultSgstRate;

  const totals = computeProjectBillTotals(sanitizedItems, cgstRateRaw, sgstRateRaw);
  const autoWords = numberToIndianRupeesWords(totals.roundedOffTotal);
  const rawWords = String(input.amountInWords ?? '');
  const amountInWords = clampString(
    rawWords.trim().length > 0 ? rawWords : autoWords,
    BLUEPRINT_LIMITS.ProjectBill.amountInWords.maxLength,
  );

  const workOrderId = clampString(String(input.workOrderId ?? ''), BLUEPRINT_LIMITS.id.maxLength);
  const contractorName =
    clampString(
      String(input.contractorName ?? DEFAULT_BILL_PROFILE.contractorName),
      BLUEPRINT_LIMITS.ProjectBill.contractorName.maxLength,
    ) || DEFAULT_BILL_PROFILE.contractorName;
  const gstNo =
    clampString(
      String(input.gstNo ?? DEFAULT_BILL_PROFILE.gstNo).toUpperCase(),
      BLUEPRINT_LIMITS.ProjectBill.gstNo.maxLength,
    ) || DEFAULT_BILL_PROFILE.gstNo;

  return {
    workOrderId,
    nameOfWork,
    contractorName,
    workOrderNo: clampString(
      String(input.workOrderNo ?? ''),
      BLUEPRINT_LIMITS.ProjectBill.workOrderNo.maxLength,
    ),
    gstNo,
    billNo,
    poNo: clampString(String(input.poNo ?? ''), BLUEPRINT_LIMITS.ProjectBill.poNo.maxLength),
    bookNo: clampString(String(input.bookNo ?? ''), BLUEPRINT_LIMITS.ProjectBill.bookNo.maxLength),
    pageNo: clampString(String(input.pageNo ?? ''), BLUEPRINT_LIMITS.ProjectBill.pageNo.maxLength),
    items: sanitizedItems,
    subTotal: totals.subTotal,
    cgstRate: totals.cgstRate,
    cgstAmount: totals.cgstAmount,
    sgstRate: totals.sgstRate,
    sgstAmount: totals.sgstAmount,
    totalAmount: totals.totalAmount,
    roundedOffTotal: totals.roundedOffTotal,
    amountInWords,
  };
}

let projectBillsTableEnsured = false;

export async function ensureProjectBillsTable(pool: Pool): Promise<void> {
  if (projectBillsTableEnsured) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS project_bills (
      id VARCHAR(128) NOT NULL PRIMARY KEY,
      owner_id VARCHAR(128) NOT NULL,
      work_order_id VARCHAR(128) NOT NULL DEFAULT '',
      name_of_work VARCHAR(500) NOT NULL,
      contractor_name VARCHAR(300) NOT NULL,
      work_order_no VARCHAR(160) NOT NULL DEFAULT '',
      gst_no VARCHAR(32) NOT NULL DEFAULT '',
      bill_no VARCHAR(64) NOT NULL,
      po_no VARCHAR(64) NOT NULL DEFAULT '',
      book_no VARCHAR(64) NOT NULL DEFAULT '',
      page_no VARCHAR(64) NOT NULL DEFAULT '',
      items LONGTEXT NOT NULL,
      sub_total DECIMAL(14,2) NOT NULL DEFAULT 0.00,
      cgst_rate DECIMAL(6,2) NOT NULL DEFAULT 9.00,
      cgst_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
      sgst_rate DECIMAL(6,2) NOT NULL DEFAULT 9.00,
      sgst_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
      total_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
      rounded_off_total DECIMAL(14,2) NOT NULL DEFAULT 0.00,
      amount_in_words VARCHAR(300) NOT NULL DEFAULT '',
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_project_bills_owner (owner_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  projectBillsTableEnsured = true;
}

let bankAccountsTableEnsured = false;

export async function ensureBankAccountsTable(pool: Pool): Promise<void> {
  if (bankAccountsTableEnsured) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS bank_accounts (
      id VARCHAR(128) NOT NULL PRIMARY KEY,
      owner_id VARCHAR(128) NOT NULL,
      bank_name VARCHAR(120) NOT NULL,
      account_holder_name VARCHAR(120) NOT NULL,
      account_number VARCHAR(48) NOT NULL,
      ifsc_code VARCHAR(20) NOT NULL,
      branch_name VARCHAR(120) NOT NULL DEFAULT '',
      account_type VARCHAR(32) NOT NULL DEFAULT 'Current',
      opening_balance DECIMAL(14,2) NOT NULL DEFAULT 0.00,
      upi_id VARCHAR(80) NOT NULL DEFAULT '',
      status VARCHAR(16) NOT NULL DEFAULT 'Active',
      remarks VARCHAR(300) NOT NULL DEFAULT '',
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_bank_accounts_owner (owner_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  bankAccountsTableEnsured = true;
}

let bankTransactionsTableEnsured = false;

export async function ensureBankTransactionsTable(pool: Pool): Promise<void> {
  if (bankTransactionsTableEnsured) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS bank_transactions (
      id VARCHAR(128) NOT NULL PRIMARY KEY,
      owner_id VARCHAR(128) NOT NULL,
      bank_account_id VARCHAR(128) NOT NULL,
      bank_account_name VARCHAR(160) NOT NULL,
      tx_date VARCHAR(10) NOT NULL,
      tx_type VARCHAR(16) NOT NULL,
      amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
      payment_mode VARCHAR(32) NOT NULL DEFAULT 'Bank Transfer',
      reference_no VARCHAR(64) NOT NULL DEFAULT '',
      description VARCHAR(300) NOT NULL DEFAULT '',
      balance_after DECIMAL(14,2) NOT NULL DEFAULT 0.00,
      operator_ids LONGTEXT NULL,
      operator_names LONGTEXT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_bank_tx_owner (owner_id),
      INDEX idx_bank_tx_account (bank_account_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  const [opIdCols] = await pool.query<RowDataPacket[]>("SHOW COLUMNS FROM bank_transactions LIKE 'operator_ids'");
  if (opIdCols.length === 0) {
    await pool.query('ALTER TABLE bank_transactions ADD COLUMN operator_ids LONGTEXT NULL AFTER balance_after');
  }
  const [opNameCols] = await pool.query<RowDataPacket[]>("SHOW COLUMNS FROM bank_transactions LIKE 'operator_names'");
  if (opNameCols.length === 0) {
    await pool.query('ALTER TABLE bank_transactions ADD COLUMN operator_names LONGTEXT NULL AFTER operator_ids');
  }
  bankTransactionsTableEnsured = true;
}

let pettyCashTableEnsured = false;

export async function ensurePettyCashTable(pool: Pool): Promise<void> {
  if (pettyCashTableEnsured) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS petty_cash_entries (
      id VARCHAR(128) NOT NULL PRIMARY KEY,
      owner_id VARCHAR(128) NOT NULL,
      entry_date VARCHAR(10) NOT NULL DEFAULT '',
      entry_type VARCHAR(16) NOT NULL DEFAULT 'Cash Out',
      category VARCHAR(64) NOT NULL,
      title VARCHAR(160) NOT NULL,
      party_name VARCHAR(120) NOT NULL DEFAULT '',
      amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
      voucher_no VARCHAR(64) NOT NULL DEFAULT '',
      bank_account_id VARCHAR(128) NOT NULL DEFAULT '',
      bank_account_name VARCHAR(160) NOT NULL DEFAULT '',
      loan_id VARCHAR(128) NOT NULL DEFAULT '',
      borrower_name VARCHAR(120) NOT NULL DEFAULT '',
      remarks VARCHAR(300) NOT NULL DEFAULT '',
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_petty_cash_owner (owner_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  const extraCols: [string, string][] = [
    ['loan_id', "ALTER TABLE petty_cash_entries ADD COLUMN loan_id VARCHAR(128) NOT NULL DEFAULT '' AFTER bank_account_name"],
    ['borrower_name', "ALTER TABLE petty_cash_entries ADD COLUMN borrower_name VARCHAR(120) NOT NULL DEFAULT '' AFTER loan_id"],
    ['operator_id', "ALTER TABLE petty_cash_entries ADD COLUMN operator_id VARCHAR(128) NOT NULL DEFAULT '' AFTER borrower_name"],
    ['operator_name', "ALTER TABLE petty_cash_entries ADD COLUMN operator_name VARCHAR(120) NOT NULL DEFAULT '' AFTER operator_id"],
    ['operator_ids', 'ALTER TABLE petty_cash_entries ADD COLUMN operator_ids LONGTEXT NULL AFTER operator_name'],
    ['operator_names', 'ALTER TABLE petty_cash_entries ADD COLUMN operator_names LONGTEXT NULL AFTER operator_ids'],
  ];
  for (const [col, ddl] of extraCols) {
    const [rows] = await pool.query<RowDataPacket[]>('SHOW COLUMNS FROM petty_cash_entries LIKE ?', [col]);
    if (rows.length === 0) {
      await pool.query(ddl);
    }
  }
  pettyCashTableEnsured = true;
}

let gstTdsReceiptsTableEnsured = false;

export async function ensureGstTdsReceiptsTable(pool: Pool): Promise<void> {
  if (gstTdsReceiptsTableEnsured) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS gst_tds_receipts (
      id VARCHAR(128) NOT NULL PRIMARY KEY,
      owner_id VARCHAR(128) NOT NULL,
      work_order_id VARCHAR(128) NOT NULL DEFAULT '',
      work_order_no VARCHAR(64) NOT NULL DEFAULT '',
      invoice_id VARCHAR(128) NOT NULL DEFAULT '',
      invoice_no VARCHAR(64) NOT NULL DEFAULT '',
      received_date VARCHAR(10) NOT NULL DEFAULT '',
      cgst_tds_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
      sgst_tds_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
      amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
      portal_reference_no VARCHAR(64) NOT NULL DEFAULT '',
      remarks VARCHAR(300) NOT NULL DEFAULT '',
      operator_ids LONGTEXT NULL,
      operator_names LONGTEXT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_gst_tds_receipts_owner (owner_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  gstTdsReceiptsTableEnsured = true;
}

let incomeTaxTableEnsured = false;

export async function ensureIncomeTaxRecordsTable(pool: Pool): Promise<void> {
  if (incomeTaxTableEnsured) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS income_tax_records (
      id VARCHAR(128) NOT NULL PRIMARY KEY,
      owner_id VARCHAR(128) NOT NULL,
      work_order_id VARCHAR(128) NOT NULL DEFAULT '',
      work_order_no VARCHAR(64) NOT NULL DEFAULT '',
      record_date VARCHAR(10) NOT NULL DEFAULT '',
      record_type VARCHAR(48) NOT NULL DEFAULT 'TDS Deducted (Invoice)',
      financial_year VARCHAR(20) NOT NULL DEFAULT '',
      challan_or_cert_no VARCHAR(64) NOT NULL,
      pan_or_tan VARCHAR(32) NOT NULL DEFAULT '',
      taxable_value DECIMAL(14,2) NOT NULL DEFAULT 0.00,
      amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
      payment_mode VARCHAR(32) NOT NULL DEFAULT 'Bank Transfer',
      bank_account_id VARCHAR(128) NOT NULL DEFAULT '',
      bank_account_name VARCHAR(160) NOT NULL DEFAULT '',
      remarks VARCHAR(300) NOT NULL DEFAULT '',
      operator_ids LONGTEXT NULL,
      operator_names LONGTEXT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_income_tax_owner (owner_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  incomeTaxTableEnsured = true;
}

let labourCessTableEnsured = false;

export async function ensureLabourCessRecordsTable(pool: Pool): Promise<void> {
  if (labourCessTableEnsured) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS labour_cess_records (
      id VARCHAR(128) NOT NULL PRIMARY KEY,
      owner_id VARCHAR(128) NOT NULL,
      work_order_id VARCHAR(128) NOT NULL DEFAULT '',
      work_order_no VARCHAR(64) NOT NULL DEFAULT '',
      record_date VARCHAR(10) NOT NULL DEFAULT '',
      record_type VARCHAR(48) NOT NULL DEFAULT 'Cess Deducted (Invoice)',
      financial_year VARCHAR(20) NOT NULL DEFAULT '',
      challan_or_ref_no VARCHAR(64) NOT NULL,
      department_name VARCHAR(120) NOT NULL DEFAULT '',
      gross_bill_value DECIMAL(14,2) NOT NULL DEFAULT 0.00,
      amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
      payment_mode VARCHAR(32) NOT NULL DEFAULT 'Bank Transfer',
      bank_account_id VARCHAR(128) NOT NULL DEFAULT '',
      bank_account_name VARCHAR(160) NOT NULL DEFAULT '',
      remarks VARCHAR(300) NOT NULL DEFAULT '',
      operator_ids LONGTEXT NULL,
      operator_names LONGTEXT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_labour_cess_owner (owner_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  labourCessTableEnsured = true;
}

let resetTableEnsured = false;

async function ensurePasswordResetTable(pool: Pool): Promise<void> {
  if (resetTableEnsured) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS password_reset_tokens (
      id VARCHAR(128) NOT NULL PRIMARY KEY,
      user_id VARCHAR(128) NOT NULL,
      token_hash VARCHAR(64) NOT NULL UNIQUE,
      expires_at BIGINT NOT NULL,
      used TINYINT(1) NOT NULL DEFAULT 0,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_prt_user (user_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  resetTableEnsured = true;
}

let userTotpColumnsPromise: Promise<void> | null = null;

async function ensureUserTotpColumns(pool: Pool): Promise<void> {
  if (!userTotpColumnsPromise) {
    userTotpColumnsPromise = (async () => {
      const checks: [string, string][] = [
        [
          'workspace_owner_id',
          "ALTER TABLE users ADD COLUMN workspace_owner_id VARCHAR(128) NOT NULL DEFAULT '' AFTER email_verified",
        ],
        [
          'full_name',
          "ALTER TABLE users ADD COLUMN full_name VARCHAR(120) NOT NULL DEFAULT '' AFTER workspace_owner_id",
        ],
        [
          'address',
          "ALTER TABLE users ADD COLUMN address VARCHAR(240) NOT NULL DEFAULT '' AFTER full_name",
        ],
        [
          'phone',
          "ALTER TABLE users ADD COLUMN phone VARCHAR(32) NOT NULL DEFAULT '' AFTER address",
        ],
        [
          'role',
          "ALTER TABLE users ADD COLUMN role VARCHAR(24) NOT NULL DEFAULT 'Administrator' AFTER phone",
        ],
        [
          'allowed_clients',
          'ALTER TABLE users ADD COLUMN allowed_clients TEXT NULL AFTER role',
        ],
        [
          'allowed_borrowers',
          'ALTER TABLE users ADD COLUMN allowed_borrowers TEXT NULL AFTER allowed_clients',
        ],
        [
          'photo_data_url',
          'ALTER TABLE users ADD COLUMN photo_data_url MEDIUMTEXT NULL AFTER allowed_borrowers',
        ],
        [
          'totp_enabled',
          'ALTER TABLE users ADD COLUMN totp_enabled TINYINT(1) NOT NULL DEFAULT 0 AFTER email_verified',
        ],
        [
          'totp_secret',
          "ALTER TABLE users ADD COLUMN totp_secret VARCHAR(128) NOT NULL DEFAULT '' AFTER totp_enabled",
        ],
        [
          'totp_pending_secret',
          "ALTER TABLE users ADD COLUMN totp_pending_secret VARCHAR(128) NOT NULL DEFAULT '' AFTER totp_secret",
        ],
      ];
      for (const [colName, ddl] of checks) {
        const [rows] = await pool.query<RowDataPacket[]>('SHOW COLUMNS FROM users LIKE ?', [
          colName,
        ]);
        if (rows.length === 0) {
          await pool.query(ddl);
        }
      }
    })().catch((err) => {
      userTotpColumnsPromise = null;
      throw err;
    });
  }
  return userTotpColumnsPromise;
}

function resolveAppBaseUrl(req: Request): string {
  const envUrl = (process.env.APP_URL || '').trim();
  if (envUrl && envUrl !== 'MY_APP_URL') {
    try {
      const parsed = new URL(envUrl);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return parsed.origin;
      }
    } catch {
      // Fall through to request headers
    }
  }

  const originHeader = String(req.headers.origin || '').trim();
  if (originHeader) {
    try {
      const parsed = new URL(originHeader);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return parsed.origin;
      }
    } catch {
      // Fall through to forwarded host
    }
  }

  const rawProto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http')
    .split(',')[0]
    .trim()
    .toLowerCase();
  const proto = rawProto === 'https' ? 'https' : 'http';
  const rawHost = String(req.headers['x-forwarded-host'] || req.get('host') || 'localhost:3000')
    .split(',')[0]
    .trim();

  try {
    const parsed = new URL(`${proto}://${rawHost}`);
    return parsed.origin;
  } catch {
    return 'http://localhost:3000';
  }
}

export function createApiRouter(): Router {
  const router = Router();
  const pool = getMariaPool();

  // Ensure newer optional columns and tables exist on live MariaDB instances without manual SQL.
  void (async () => {
    try {
      const [cols] = await pool.query<RowDataPacket[]>(
        "SHOW COLUMNS FROM security_deposits LIKE 'circle_name'",
      );
      if (cols.length === 0) {
        await pool.query(
          "ALTER TABLE security_deposits ADD COLUMN circle_name VARCHAR(16) NOT NULL DEFAULT '' AFTER po_number",
        );
      }
      const [expStatusCols] = await pool.query<RowDataPacket[]>(
        "SHOW COLUMNS FROM project_expenses LIKE 'status'",
      );
      if (expStatusCols.length === 0) {
        await pool.query(
          "ALTER TABLE project_expenses ADD COLUMN status VARCHAR(16) NOT NULL DEFAULT 'Paid' AFTER payment_mode",
        );
      }
      await pool.query(`
        CREATE TABLE IF NOT EXISTS sd_reminder_emails (
          sd_id VARCHAR(128) NOT NULL,
          due_date VARCHAR(10) NOT NULL,
          recipient_email VARCHAR(255) NOT NULL,
          sent_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY (sd_id, due_date),
          INDEX idx_sd_rem_sent (sent_at)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
      await pool.query(`
        CREATE TABLE IF NOT EXISTS loan_expenses (
          id VARCHAR(128) NOT NULL PRIMARY KEY,
          owner_id VARCHAR(128) NOT NULL,
          loan_id VARCHAR(128) NOT NULL,
          borrower_name VARCHAR(120) NOT NULL,
          work_order_id VARCHAR(128) NOT NULL DEFAULT '',
          work_order_no VARCHAR(64) NOT NULL DEFAULT '',
          client_name VARCHAR(120) NOT NULL,
          expense_date VARCHAR(10) NOT NULL DEFAULT '',
          expense_type VARCHAR(48) NOT NULL DEFAULT 'Misc Exp',
          title VARCHAR(160) NOT NULL DEFAULT '',
          paid_to VARCHAR(120) NOT NULL DEFAULT '',
          project_expense_id VARCHAR(128) NOT NULL DEFAULT '',
          amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
          payment_mode VARCHAR(32) NOT NULL DEFAULT 'Bank Transfer',
          remarks VARCHAR(300) NOT NULL DEFAULT '',
          created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          INDEX idx_loan_expenses_owner (owner_id),
          INDEX idx_loan_expenses_loan (loan_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
      await ensureProjectBillsTable(pool);
      await ensureBankAccountsTable(pool);
      await ensurePettyCashTable(pool);
      await ensureIncomeTaxRecordsTable(pool);
      await ensureLabourCessRecordsTable(pool);
      await ensureUserTotpColumns(pool);
      const bankLinkMigrations: [string, string, string][] = [
        [
          'labour_payments',
          'bank_account_id',
          "ALTER TABLE labour_payments ADD COLUMN bank_account_id VARCHAR(128) NOT NULL DEFAULT '' AFTER payment_mode",
        ],
        [
          'labour_payments',
          'bank_account_name',
          "ALTER TABLE labour_payments ADD COLUMN bank_account_name VARCHAR(160) NOT NULL DEFAULT '' AFTER bank_account_id",
        ],
        [
          'vendor_transactions',
          'bank_account_id',
          "ALTER TABLE vendor_transactions ADD COLUMN bank_account_id VARCHAR(128) NOT NULL DEFAULT '' AFTER payment_mode",
        ],
        [
          'vendor_transactions',
          'bank_account_name',
          "ALTER TABLE vendor_transactions ADD COLUMN bank_account_name VARCHAR(160) NOT NULL DEFAULT '' AFTER bank_account_id",
        ],
        [
          'vendor_transactions',
          'project_expense_id',
          "ALTER TABLE vendor_transactions ADD COLUMN project_expense_id VARCHAR(128) NOT NULL DEFAULT '' AFTER bank_account_name",
        ],
        [
          'project_expenses',
          'bank_account_id',
          "ALTER TABLE project_expenses ADD COLUMN bank_account_id VARCHAR(128) NOT NULL DEFAULT '' AFTER payment_mode",
        ],
        [
          'project_expenses',
          'bank_account_name',
          "ALTER TABLE project_expenses ADD COLUMN bank_account_name VARCHAR(160) NOT NULL DEFAULT '' AFTER bank_account_id",
        ],
        [
          'project_expenses',
          'loan_id',
          "ALTER TABLE project_expenses ADD COLUMN loan_id VARCHAR(128) NOT NULL DEFAULT '' AFTER bank_account_name",
        ],
        [
          'project_expenses',
          'borrower_name',
          "ALTER TABLE project_expenses ADD COLUMN borrower_name VARCHAR(120) NOT NULL DEFAULT '' AFTER loan_id",
        ],
        [
          'project_expenses',
          'vendor_allocations',
          'ALTER TABLE project_expenses ADD COLUMN vendor_allocations LONGTEXT NULL AFTER borrower_name',
        ],
        [
          'gst_payments',
          'bank_account_id',
          "ALTER TABLE gst_payments ADD COLUMN bank_account_id VARCHAR(128) NOT NULL DEFAULT '' AFTER payment_mode",
        ],
        [
          'gst_payments',
          'bank_account_name',
          "ALTER TABLE gst_payments ADD COLUMN bank_account_name VARCHAR(160) NOT NULL DEFAULT '' AFTER bank_account_id",
        ],
        [
          'loan_expenses',
          'bank_account_id',
          "ALTER TABLE loan_expenses ADD COLUMN bank_account_id VARCHAR(128) NOT NULL DEFAULT '' AFTER payment_mode",
        ],
        [
          'loan_expenses',
          'bank_account_name',
          "ALTER TABLE loan_expenses ADD COLUMN bank_account_name VARCHAR(160) NOT NULL DEFAULT '' AFTER bank_account_id",
        ],
        [
          'loan_expenses',
          'title',
          "ALTER TABLE loan_expenses ADD COLUMN title VARCHAR(160) NOT NULL DEFAULT '' AFTER expense_type",
        ],
        [
          'loan_expenses',
          'paid_to',
          "ALTER TABLE loan_expenses ADD COLUMN paid_to VARCHAR(120) NOT NULL DEFAULT '' AFTER title",
        ],
        [
          'loan_expenses',
          'project_expense_id',
          "ALTER TABLE loan_expenses ADD COLUMN project_expense_id VARCHAR(128) NOT NULL DEFAULT '' AFTER paid_to",
        ],
        [
          'loan_expenses',
          'vendor_id',
          "ALTER TABLE loan_expenses ADD COLUMN vendor_id VARCHAR(128) NOT NULL DEFAULT '' AFTER project_expense_id",
        ],
        [
          'loan_expenses',
          'vendor_name',
          "ALTER TABLE loan_expenses ADD COLUMN vendor_name VARCHAR(120) NOT NULL DEFAULT '' AFTER vendor_id",
        ],
        [
          'loan_expenses',
          'status',
          "ALTER TABLE loan_expenses ADD COLUMN status VARCHAR(16) NOT NULL DEFAULT 'Paid' AFTER vendor_name",
        ],
        [
          'earnest_money',
          'interest_rate',
          'ALTER TABLE earnest_money ADD COLUMN interest_rate DECIMAL(5,2) NOT NULL DEFAULT 0.00 AFTER deposited_amount',
        ],
        [
          'earnest_money',
          'file_name',
          "ALTER TABLE earnest_money ADD COLUMN file_name VARCHAR(200) NOT NULL DEFAULT '' AFTER remarks",
        ],
        [
          'earnest_money',
          'file_type',
          "ALTER TABLE earnest_money ADD COLUMN file_type VARCHAR(100) NOT NULL DEFAULT '' AFTER file_name",
        ],
        [
          'earnest_money',
          'file_size',
          'ALTER TABLE earnest_money ADD COLUMN file_size BIGINT NOT NULL DEFAULT 0 AFTER file_type',
        ],
        [
          'earnest_money',
          'has_cloud_file',
          'ALTER TABLE earnest_money ADD COLUMN has_cloud_file TINYINT(1) NOT NULL DEFAULT 0 AFTER file_size',
        ],
        [
          'earnest_money',
          'chunk_count',
          'ALTER TABLE earnest_money ADD COLUMN chunk_count INT NOT NULL DEFAULT 0 AFTER has_cloud_file',
        ],
        [
          'work_orders',
          'file_name',
          "ALTER TABLE work_orders ADD COLUMN file_name VARCHAR(200) NOT NULL DEFAULT '' AFTER notes",
        ],
        [
          'work_orders',
          'file_type',
          "ALTER TABLE work_orders ADD COLUMN file_type VARCHAR(100) NOT NULL DEFAULT '' AFTER file_name",
        ],
        [
          'work_orders',
          'file_size',
          'ALTER TABLE work_orders ADD COLUMN file_size BIGINT NOT NULL DEFAULT 0 AFTER file_type',
        ],
        [
          'work_orders',
          'has_cloud_file',
          'ALTER TABLE work_orders ADD COLUMN has_cloud_file TINYINT(1) NOT NULL DEFAULT 0 AFTER file_size',
        ],
        [
          'work_orders',
          'chunk_count',
          'ALTER TABLE work_orders ADD COLUMN chunk_count INT NOT NULL DEFAULT 0 AFTER has_cloud_file',
        ],
        [
          'loans',
          'bank_account_id',
          "ALTER TABLE loans ADD COLUMN bank_account_id VARCHAR(128) NOT NULL DEFAULT '' AFTER payment_mode",
        ],
        [
          'loans',
          'bank_account_name',
          "ALTER TABLE loans ADD COLUMN bank_account_name VARCHAR(160) NOT NULL DEFAULT '' AFTER bank_account_id",
        ],
        [
          'invoices',
          'gst_hold_status',
          "ALTER TABLE invoices ADD COLUMN gst_hold_status VARCHAR(16) NOT NULL DEFAULT 'None' AFTER status",
        ],
        [
          'invoices',
          'gst_hold_amount',
          'ALTER TABLE invoices ADD COLUMN gst_hold_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00 AFTER gst_hold_status',
        ],
        [
          'invoices',
          'gst_released_date',
          "ALTER TABLE invoices ADD COLUMN gst_released_date VARCHAR(10) NOT NULL DEFAULT '' AFTER gst_hold_amount",
        ],
        [
          'invoices',
          'gst_released_bank_account_id',
          "ALTER TABLE invoices ADD COLUMN gst_released_bank_account_id VARCHAR(128) NOT NULL DEFAULT '' AFTER gst_released_date",
        ],
        [
          'invoices',
          'gst_released_bank_name',
          "ALTER TABLE invoices ADD COLUMN gst_released_bank_name VARCHAR(160) NOT NULL DEFAULT '' AFTER gst_released_bank_account_id",
        ],
        [
          'workspaces',
          'custom_loan_client_names',
          'ALTER TABLE workspaces ADD COLUMN custom_loan_client_names LONGTEXT NULL',
        ],
        [
          'petty_cash_entries',
          'operator_id',
          "ALTER TABLE petty_cash_entries ADD COLUMN operator_id VARCHAR(128) NOT NULL DEFAULT ''",
        ],
        [
          'petty_cash_entries',
          'operator_name',
          "ALTER TABLE petty_cash_entries ADD COLUMN operator_name VARCHAR(120) NOT NULL DEFAULT ''",
        ],
        ...[
          'work_orders',
          'purchase_orders',
          'earnest_money',
          'security_deposits',
          'inventory_items',
          'labour_payments',
          'vendors',
          'vendor_transactions',
          'gst_payments',
          'project_expenses',
          'invoices',
          'loans',
          'petty_cash_entries',
        ].flatMap((tbl): [string, string, string][] => [
          [tbl, 'operator_ids', `ALTER TABLE ${tbl} ADD COLUMN operator_ids LONGTEXT NULL`],
          [tbl, 'operator_names', `ALTER TABLE ${tbl} ADD COLUMN operator_names LONGTEXT NULL`],
        ]),
      ];
      for (const [tbl, col, ddl] of bankLinkMigrations) {
        const [colRows] = await pool.query<RowDataPacket[]>(`SHOW COLUMNS FROM ${tbl} LIKE ?`, [col]);
        if (colRows.length === 0) {
          await pool.query(ddl);
        }
      }
    } catch (err) {
      console.warn('[MariaDB schema check] startup check skipped:', err);
    }
  })();

  const resolveSdReminderRecipient = (ownerEmail: string): string => ownerEmail;

  const mapInvoiceForReminder = (r: RowDataPacket): Invoice => ({
    id: String(r.id),
    ownerId: String(r.owner_id),
    workOrderId: String(r.work_order_id ?? ''),
    workOrderNo: String(r.work_order_no ?? ''),
    invoiceNo: String(r.invoice_no ?? ''),
    invoiceDate: String(r.invoice_date ?? ''),
    supplierName: String(r.supplier_name ?? ''),
    supplierAddress: String(r.supplier_address ?? ''),
    supplierGstin: String(r.supplier_gstin ?? ''),
    supplierPan: String(r.supplier_pan ?? ''),
    supplierState: String(r.supplier_state ?? ''),
    supplierStateCode: String(r.supplier_state_code ?? ''),
    supplierContact: String(r.supplier_contact ?? ''),
    billedToName: String(r.billed_to_name ?? ''),
    billedToAddress: String(r.billed_to_address ?? ''),
    billedToGstin: String(r.billed_to_gstin ?? ''),
    billedToPan: String(r.billed_to_pan ?? ''),
    buyersOrderNo: String(r.buyers_order_no ?? ''),
    buyersOrderDate: String(r.buyers_order_date ?? ''),
    mbNo: String(r.mb_no ?? ''),
    pageNo: String(r.page_no ?? ''),
    receiptVoucherNo: String(r.receipt_voucher_no ?? ''),
    receiptVoucherDate: String(r.receipt_voucher_date ?? ''),
    dateOfCompletion: String(r.date_of_completion ?? ''),
    poNo: String(r.po_no ?? ''),
    poDate: String(r.po_date ?? ''),
    items: [],
    totalTaxableAmount: Number(r.total_taxable_amount ?? 0),
    totalCgstAmount: Number(r.total_cgst_amount ?? 0),
    totalSgstAmount: Number(r.total_sgst_amount ?? 0),
    totalInvoiceValue: Number(r.total_invoice_value ?? 0),
    roundedOffTotal: Number(r.rounded_off_total ?? 0),
    amountInWords: String(r.amount_in_words ?? ''),
    bankName: String(r.bank_name ?? ''),
    bankAccountNo: String(r.bank_account_no ?? ''),
    bankIfsc: String(r.bank_ifsc ?? ''),
    jurisdictionNote: String(r.jurisdiction_note ?? ''),
    certificationNote: String(r.certification_note ?? ''),
    status: (String(r.status ?? 'Draft') as InvoiceStatus),
  });

  const runSdReminderEmailSweep = async (): Promise<void> => {
    if (!isSmtpConfigured()) return;
    try {
      const todayIso = todayIsoDate();
      const [sdRows] = await pool.query<RowDataPacket[]>(
        `SELECT sd.*, u.email AS owner_email, w.client_name AS wo_client_name, ws.currency_code
         FROM security_deposits sd
         INNER JOIN users u ON u.id = sd.owner_id
         LEFT JOIN work_orders w ON w.id = sd.work_order_id AND w.owner_id = sd.owner_id
         LEFT JOIN workspaces ws ON ws.owner_id = sd.owner_id
         WHERE sd.status = 'Held'`,
      );
      if (sdRows.length === 0) return;

      const ownerIds = Array.from(new Set(sdRows.map((r) => String(r.owner_id))));
      const invoicesByOwner = new Map<string, Invoice[]>();
      for (const ownerId of ownerIds) {
        const [invRows] = await pool.query<RowDataPacket[]>(
          'SELECT * FROM invoices WHERE owner_id = ?',
          [ownerId],
        );
        invoicesByOwner.set(ownerId, invRows.map(mapInvoiceForReminder));
      }

      for (const row of sdRows) {
        const ownerId = String(row.owner_id);
        const ownerInvoices = invoicesByOwner.get(ownerId) ?? [];
        const reminder = computeSdWithdrawalReminder(
          {
            workOrderId: String(row.work_order_id ?? ''),
            workOrderNo: String(row.work_order_no ?? ''),
            poNumber: String(row.po_number ?? ''),
            circleName: coerceCircleName(row.circle_name),
            completionDate: String(row.completion_date ?? ''),
            status: 'Held',
          },
          ownerInvoices,
          todayIso,
        );

        // Send automatically the day before due date (1 day left) or on due day if missed while offline
        if (
          !reminder.dueDate ||
          (reminder.daysRemaining !== 1 && reminder.daysRemaining !== 0)
        ) {
          continue;
        }

        const sdId = String(row.id);
        const [sentRows] = await pool.query<RowDataPacket[]>(
          'SELECT 1 FROM sd_reminder_emails WHERE sd_id = ? AND due_date = ? LIMIT 1',
          [sdId, reminder.dueDate],
        );
        if (sentRows.length > 0) continue;

        const recipient = resolveSdReminderRecipient(String(row.owner_email ?? ''));
        if (!recipient) continue;

        const currency = (String(row.currency_code || 'INR') as CurrencyCode);
        await sendSdWithdrawalReminderEmail({
          toEmail: recipient,
          clientName: String(row.wo_client_name || row.work_order_no || ''),
          poNumber: String(row.po_number ?? ''),
          circleName: reminder.circleName,
          retentionLabel: reminder.retentionLabel,
          subDivisionName: String(row.sub_division_name ?? ''),
          completionDateFormatted: formatDisplayDate(reminder.completionDate),
          dueDateFormatted: formatDisplayDate(reminder.dueDate),
          totalBillValueFormatted: formatCurrency(Number(row.total_bill_value ?? 0), currency),
          securityAmountFormatted: formatCurrency(Number(row.security_amount ?? 0), currency),
          daysRemaining: reminder.daysRemaining,
        });

        await pool.query(
          'INSERT IGNORE INTO sd_reminder_emails (sd_id, due_date, recipient_email) VALUES (?, ?, ?)',
          [sdId, reminder.dueDate, recipient],
        );
      }
    } catch (err) {
      console.warn('[SD Reminder Email Sweep] failed:', err);
    }
  };

  if (process.env.VITE_DB_BACKEND === 'mariadb' && isSmtpConfigured()) {
    const startupTimer = setTimeout(() => {
      void runSdReminderEmailSweep();
    }, 30_000);
    startupTimer.unref();
    const intervalTimer = setInterval(() => {
      void runSdReminderEmailSweep();
    }, 6 * 60 * 60 * 1000);
    intervalTimer.unref();
  }

  // ---------------------------------------------------------------------------
  // Health & Authentication
  // ---------------------------------------------------------------------------
  router.get(
    '/health',
    asyncHandler(async (_req, res) => {
      await pool.query('SELECT 1');
      res.json({ ok: true, backend: 'mariadb' });
    }),
  );

  router.get(
    '/auth/status',
    asyncHandler(async (_req, res) => {
      const [rows] = await pool.query<RowDataPacket[]>('SELECT COUNT(*) AS cnt FROM users');
      const count = Number(rows[0]?.cnt ?? 0);
      res.json({ hasUsers: count > 0 });
    }),
  );

  router.post(
    '/auth/bootstrap',
    asyncHandler(async (req, res) => {
      const email = String(req.body?.email ?? '').trim().toLowerCase();
      const password = String(req.body?.password ?? '');
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        res.status(400).json({ error: 'Please provide a valid email address.' });
        return;
      }
      if (password.length < 8) {
        res.status(400).json({ error: 'Password must be at least 8 characters long.' });
        return;
      }

      const [existingRows] = await pool.query<RowDataPacket[]>(
        'SELECT COUNT(*) AS cnt FROM users',
      );
      if (Number(existingRows[0]?.cnt ?? 0) > 0) {
        res.status(409).json({
          error: 'An account already exists in MariaDB. Please sign in with your credentials.',
        });
        return;
      }

      await ensureUserTotpColumns(pool);
      const uid = makeId('usr');
      const passwordHash = hashPassword(password);
      await pool.query(
        "INSERT INTO users (id, email, password_hash, email_verified, workspace_owner_id, role, full_name) VALUES (?, ?, ?, 1, ?, 'Administrator', '')",
        [uid, email, passwordHash, uid],
      );

      const user = {
        uid,
        email,
        emailVerified: true,
        workspaceOwnerId: uid,
        role: 'Administrator' as UserRole,
        allowedClients: [] as string[],
        allowedBorrowers: [] as string[],
        fullName: '',
      };
      const token = signAuthToken(user);
      setSessionCookie(req, res, token);
      res.status(201).json({ token, user });
    }),
  );

  router.post(
    '/auth/login',
    asyncHandler(async (req, res) => {
      await ensureUserTotpColumns(pool);
      const email = String(req.body?.email ?? '').trim().toLowerCase();
      const password = String(req.body?.password ?? '');
      if (!email || !password) {
        res.status(400).json({ error: 'Please enter both your email address and password.' });
        return;
      }

      const [rows] = await pool.query<RowDataPacket[]>(
        'SELECT id, email, password_hash, email_verified, workspace_owner_id, role, allowed_clients, allowed_borrowers, photo_data_url, full_name, totp_enabled, totp_secret FROM users WHERE LOWER(email) = ? LIMIT 1',
        [email],
      );
      const userRow = rows[0];
      if (!userRow || !verifyPassword(password, String(userRow.password_hash ?? ''))) {
        res.status(401).json({ error: 'Invalid email or password.' });
        return;
      }

      const uid = String(userRow.id);
      const workspaceOwnerId = String(userRow.workspace_owner_id || '').trim() || uid;
      const role: UserRole =
        uid === workspaceOwnerId ? 'Administrator' : coerceUserRole(userRow.role);
      const allowedClients =
        role === 'Operator' ? normalizeAllowedClients(userRow.allowed_clients) : [];
      const allowedBorrowers =
        role === 'Operator' ? normalizeAllowedBorrowers(userRow.allowed_borrowers) : [];
      const rawPhoto = String(userRow.photo_data_url ?? '');
      const photoDataUrl = isValidPhotoDataUrl(rawPhoto) ? rawPhoto : '';
      const user = {
        uid,
        email: String(userRow.email),
        emailVerified: Boolean(userRow.email_verified),
        workspaceOwnerId,
        role,
        fullName: String(userRow.full_name ?? ''),
        allowedClients,
        allowedBorrowers,
      };

      const totpEnabled = Number(userRow.totp_enabled) === 1;
      const totpSecret = String(userRow.totp_secret ?? '').trim();
      if (totpEnabled && totpSecret.length >= 16) {
        const challengeToken = sign2faChallengeToken(user);
        res.setHeader('Cache-Control', 'no-store');
        res.json({ requires2fa: true, challengeToken, email: user.email });
        return;
      }

      const token = signAuthToken(user);
      setSessionCookie(req, res, token);
      res.json({ token, user: { ...user, photoDataUrl } });
    }),
  );

  router.post(
    '/auth/login/2fa',
    asyncHandler(async (req, res) => {
      await ensureUserTotpColumns(pool);
      const challengeToken = String(req.body?.challengeToken ?? '').trim();
      const code = String(req.body?.code ?? '').trim();
      if (!challengeToken || !code) {
        res.status(400).json({ error: 'Please enter the 6-digit code from Google Authenticator.' });
        return;
      }

      const challengeUser = verify2faChallengeToken(challengeToken);
      if (!challengeUser) {
        res.status(401).json({
          error: '2FA verification window expired. Please sign in with your email and password again.',
        });
        return;
      }

      const [rows] = await pool.query<RowDataPacket[]>(
        'SELECT id, email, email_verified, workspace_owner_id, role, allowed_clients, allowed_borrowers, photo_data_url, full_name, totp_enabled, totp_secret FROM users WHERE id = ? LIMIT 1',
        [challengeUser.uid],
      );
      const userRow = rows[0];
      const totpEnabled = Number(userRow?.totp_enabled) === 1;
      const totpSecret = String(userRow?.totp_secret ?? '').trim();
      if (!userRow || !totpEnabled || totpSecret.length < 16) {
        res.status(401).json({ error: 'Two-factor authentication is not active for this account.' });
        return;
      }

      if (!verifyTotpCode(totpSecret, code)) {
        res.status(401).json({
          error: 'Invalid 6-digit Google Authenticator code. Confirm your device time is synced and try again.',
        });
        return;
      }

      const uid = String(userRow.id);
      const workspaceOwnerId = String(userRow.workspace_owner_id || '').trim() || uid;
      const role: UserRole =
        uid === workspaceOwnerId ? 'Administrator' : coerceUserRole(userRow.role);
      const allowedClients =
        role === 'Operator' ? normalizeAllowedClients(userRow.allowed_clients) : [];
      const allowedBorrowers =
        role === 'Operator' ? normalizeAllowedBorrowers(userRow.allowed_borrowers) : [];
      const rawPhoto = String(userRow.photo_data_url ?? '');
      const photoDataUrl = isValidPhotoDataUrl(rawPhoto) ? rawPhoto : '';
      const user = {
        uid,
        email: String(userRow.email),
        emailVerified: Boolean(userRow.email_verified),
        workspaceOwnerId,
        role,
        fullName: String(userRow.full_name ?? ''),
        allowedClients,
        allowedBorrowers,
      };
      const token = signAuthToken(user);
      setSessionCookie(req, res, token);
      res.json({ token, user: { ...user, photoDataUrl } });
    }),
  );

  router.post(
    '/auth/logout',
    asyncHandler(async (req, res) => {
      clearSessionCookie(req, res);
      res.json({ ok: true });
    }),
  );

  const hydrateAuthUserFromDb = asyncHandler(async (req, res, next) => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    await ensureUserTotpColumns(pool);
    const [rows] = await pool.query<RowDataPacket[]>(
      'SELECT id, email, email_verified, workspace_owner_id, role, allowed_clients, allowed_borrowers, full_name FROM users WHERE id = ? LIMIT 1',
      [req.authUser.uid],
    );
    const row = rows[0];
    if (!row) {
      res.status(401).json({ error: 'This user account is no longer active.' });
      return;
    }
    const uid = String(row.id);
    const workspaceOwnerId = String(row.workspace_owner_id || '').trim() || uid;
    const role: UserRole =
      uid === workspaceOwnerId ? 'Administrator' : coerceUserRole(row.role);
    const allowedClients =
      role === 'Operator' ? normalizeAllowedClients(row.allowed_clients) : [];
    const allowedBorrowers =
      role === 'Operator' ? normalizeAllowedBorrowers(row.allowed_borrowers) : [];
    req.authUser = {
      uid,
      email: String(row.email || req.authUser.email),
      emailVerified: Boolean(row.email_verified),
      workspaceOwnerId,
      role,
      fullName: String(row.full_name ?? ''),
      allowedClients,
      allowedBorrowers,
    };
    next();
  });

  router.get(
    '/auth/me',
    requireAuth,
    hydrateAuthUserFromDb,
    asyncHandler(async (req, res) => {
      await ensureUserTotpColumns(pool);
      const [rows] = await pool.query<RowDataPacket[]>(
        'SELECT photo_data_url FROM users WHERE id = ? LIMIT 1',
        [req.authUser!.uid],
      );
      const rawPhoto = String(rows[0]?.photo_data_url ?? '');
      const photoDataUrl = isValidPhotoDataUrl(rawPhoto) ? rawPhoto : '';
      res.setHeader('Cache-Control', 'no-store');
      res.json({ user: { ...req.authUser!, photoDataUrl } });
    }),
  );

  router.get(
    '/auth/2fa/status',
    requireAuth,
    asyncHandler(async (req, res) => {
      await ensureUserTotpColumns(pool);
      const uid = req.authUser!.uid;
      const [rows] = await pool.query<RowDataPacket[]>(
        'SELECT totp_enabled, totp_secret FROM users WHERE id = ? LIMIT 1',
        [uid],
      );
      const row = rows[0];
      const enabled =
        Boolean(row && Number(row.totp_enabled) === 1 && String(row.totp_secret ?? '').trim().length >= 16);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ enabled });
    }),
  );

  router.post(
    '/auth/2fa/setup',
    requireAuth,
    asyncHandler(async (req, res) => {
      await ensureUserTotpColumns(pool);
      const uid = req.authUser!.uid;
      const [rows] = await pool.query<RowDataPacket[]>(
        'SELECT email, totp_enabled FROM users WHERE id = ? LIMIT 1',
        [uid],
      );
      const row = rows[0];
      if (!row) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      if (Number(row.totp_enabled) === 1) {
        res.status(409).json({
          error: 'Google Authenticator 2FA is already enabled. Disable it first before generating a new key.',
        });
        return;
      }

      const secret = generateTotpSecret();
      await pool.query('UPDATE users SET totp_pending_secret = ? WHERE id = ?', [secret, uid]);
      const accountEmail = String(row.email || req.authUser!.email || 'admin@shiventerprise.org');
      const otpauthUrl = buildOtpAuthUri(accountEmail, secret, 'Shiv Enterprise ERP');

      res.setHeader('Cache-Control', 'no-store');
      res.json({ secret, otpauthUrl });
    }),
  );

  router.post(
    '/auth/2fa/verify-setup',
    requireAuth,
    asyncHandler(async (req, res) => {
      await ensureUserTotpColumns(pool);
      const uid = req.authUser!.uid;
      const code = String(req.body?.code ?? '').trim();
      const [rows] = await pool.query<RowDataPacket[]>(
        'SELECT totp_pending_secret FROM users WHERE id = ? LIMIT 1',
        [uid],
      );
      const pendingSecret = String(rows[0]?.totp_pending_secret ?? '').trim();
      if (!pendingSecret) {
        res.status(400).json({
          error: 'No active 2FA setup found. Click Enable Google Authenticator to generate a new QR code.',
        });
        return;
      }
      if (!verifyTotpCode(pendingSecret, code)) {
        res.status(400).json({
          error: 'Invalid 6-digit verification code. Scan the QR code in Google Authenticator and enter the current code.',
        });
        return;
      }

      await pool.query(
        "UPDATE users SET totp_secret = ?, totp_enabled = 1, totp_pending_secret = '' WHERE id = ?",
        [pendingSecret, uid],
      );
      res.json({ ok: true, enabled: true });
    }),
  );

  router.post(
    '/auth/2fa/disable',
    requireAuth,
    asyncHandler(async (req, res) => {
      await ensureUserTotpColumns(pool);
      const uid = req.authUser!.uid;
      const currentPassword = String(req.body?.currentPassword ?? '');
      const code = String(req.body?.code ?? '').trim();

      const [rows] = await pool.query<RowDataPacket[]>(
        'SELECT password_hash, totp_enabled, totp_secret FROM users WHERE id = ? LIMIT 1',
        [uid],
      );
      const row = rows[0];
      if (!row || !verifyPassword(currentPassword, String(row.password_hash ?? ''))) {
        res.status(401).json({ error: 'Current password is incorrect.' });
        return;
      }
      if (Number(row.totp_enabled) !== 1 || !String(row.totp_secret ?? '').trim()) {
        res.status(400).json({ error: 'Two-factor authentication is not currently enabled.' });
        return;
      }
      if (!verifyTotpCode(String(row.totp_secret), code)) {
        res.status(401).json({ error: 'Invalid 6-digit Google Authenticator code.' });
        return;
      }

      await pool.query(
        "UPDATE users SET totp_enabled = 0, totp_secret = '', totp_pending_secret = '' WHERE id = ?",
        [uid],
      );
      res.json({ ok: true, enabled: false });
    }),
  );

  router.post(
    '/auth/change-password',
    requireAuth,
    asyncHandler(async (req, res) => {
      const uid = req.authUser!.uid;
      const currentPassword = String(req.body?.currentPassword ?? '');
      const newPassword = String(req.body?.newPassword ?? '');
      if (newPassword.length < 8) {
        res.status(400).json({ error: 'New password must be at least 8 characters long.' });
        return;
      }
      const [rows] = await pool.query<RowDataPacket[]>(
        'SELECT password_hash FROM users WHERE id = ? LIMIT 1',
        [uid],
      );
      if (!rows[0] || !verifyPassword(currentPassword, String(rows[0].password_hash ?? ''))) {
        res.status(401).json({ error: 'Current password is incorrect.' });
        return;
      }
      await pool.query('UPDATE users SET password_hash = ? WHERE id = ?', [
        hashPassword(newPassword),
        uid,
      ]);
      await ensurePasswordResetTable(pool);
      await pool.query('UPDATE password_reset_tokens SET used = 1 WHERE user_id = ? AND used = 0', [
        uid,
      ]);
      res.json({ ok: true });
    }),
  );

  router.post(
    '/auth/forgot-password',
    asyncHandler(async (req, res) => {
      const email = String(req.body?.email ?? '').trim().toLowerCase();
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        res.status(400).json({ error: 'Please enter a valid email address.' });
        return;
      }

      if (!isSmtpConfigured()) {
        res.status(503).json({
          error:
            'Email password reset is not configured yet. Add SMTP_USER and SMTP_PASS (Gmail App Password) to .env, or reset via SSH: npm run set-password:vps',
        });
        return;
      }

      await ensurePasswordResetTable(pool);
      await pool.query('DELETE FROM password_reset_tokens WHERE expires_at < ? OR used = 1', [
        Date.now(),
      ]);

      const [rows] = await pool.query<RowDataPacket[]>(
        'SELECT id, email FROM users WHERE LOWER(email) = ? LIMIT 1',
        [email],
      );
      const userRow = rows[0];

      if (userRow) {
        const userId = String(userRow.id);
        const userEmail = String(userRow.email);
        const rawToken = crypto.randomBytes(32).toString('hex');
        const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
        const tokenId = makeId('prt');
        const expiresAt = Date.now() + 15 * 60 * 1000; // 15 minutes

        await pool.query(
          'UPDATE password_reset_tokens SET used = 1 WHERE user_id = ? AND used = 0',
          [userId],
        );
        await pool.query(
          'INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at, used) VALUES (?, ?, ?, ?, 0)',
          [tokenId, userId, tokenHash, expiresAt],
        );

        const baseUrl = resolveAppBaseUrl(req);
        const resetUrl = `${baseUrl}/?resetToken=${rawToken}`;

        try {
          await sendPasswordResetEmail({ toEmail: userEmail, resetUrl });
        } catch (mailErr) {
          await pool.query('DELETE FROM password_reset_tokens WHERE id = ?', [tokenId]);
          const msg = mailErr instanceof Error ? mailErr.message : 'SMTP delivery failed.';
          console.error('[SMTP] Failed to send password reset email:', msg);
          res.status(502).json({
            error:
              'Unable to send reset email via SMTP. Check your Gmail SMTP_USER / SMTP_PASS App Password in .env and try again.',
          });
          return;
        }
      }

      res.json({
        ok: true,
        message:
          'If an account with that email exists, a password reset link has been sent. Please check your inbox and spam folder.',
      });
    }),
  );

  router.post(
    '/auth/reset-password',
    asyncHandler(async (req, res) => {
      const token = String(req.body?.token ?? '').trim();
      const newPassword = String(req.body?.newPassword ?? '');

      if (!/^[a-f0-9]{64}$/i.test(token)) {
        res.status(400).json({
          error: 'This password reset link is invalid or malformed. Please request a new one.',
        });
        return;
      }
      if (newPassword.length < 8) {
        res.status(400).json({ error: 'New password must be at least 8 characters long.' });
        return;
      }

      await ensurePasswordResetTable(pool);
      const tokenHash = crypto.createHash('sha256').update(token).digest('hex');

      const conn = await pool.getConnection();
      try {
        await conn.beginTransaction();
        const [rows] = await conn.query<RowDataPacket[]>(
          'SELECT id, user_id, expires_at, used FROM password_reset_tokens WHERE token_hash = ? LIMIT 1 FOR UPDATE',
          [tokenHash],
        );
        const tokenRow = rows[0];
        if (
          !tokenRow ||
          Number(tokenRow.used) !== 0 ||
          Number(tokenRow.expires_at) < Date.now()
        ) {
          await conn.rollback();
          res.status(400).json({
            error: 'This password reset link is invalid or has expired. Please request a new one.',
          });
          return;
        }

        const [markRes] = await conn.query<ResultSetHeader>(
          'UPDATE password_reset_tokens SET used = 1 WHERE id = ? AND used = 0',
          [String(tokenRow.id)],
        );
        if (markRes.affectedRows !== 1) {
          await conn.rollback();
          res.status(400).json({
            error: 'This password reset link has already been used. Please request a new one.',
          });
          return;
        }

        const userId = String(tokenRow.user_id);
        await conn.query('UPDATE users SET password_hash = ? WHERE id = ?', [
          hashPassword(newPassword),
          userId,
        ]);
        await conn.query(
          'UPDATE password_reset_tokens SET used = 1 WHERE user_id = ? AND used = 0',
          [userId],
        );
        await conn.commit();
      } catch (err) {
        await conn.rollback();
        throw err;
      } finally {
        conn.release();
      }

      clearSessionCookie(req, res);
      res.json({
        ok: true,
        message: 'Password updated successfully. You can now sign in with your new password.',
      });
    }),
  );

  // All data endpoints require valid Bearer auth and live DB role hydration
  router.use(requireAuth);
  router.use(hydrateAuthUserFromDb);
  router.use((req, res, next) => {
    const authed = (req as AuthedRequest).authUser;
    if (!authed) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (authed.role === 'Administrator') {
      next();
      return;
    }
    // Operators may only read workspace operations; client-restricted operators cannot access company-wide firm documents
    const restrictedOperator = isClientRestrictedOperator(
      authed.role,
      authed.allowedClients,
      authed.allowedBorrowers,
    );
    const isAllowedOperatorRead =
      req.method === 'GET' &&
      (req.path === '/operations' ||
        (!restrictedOperator && /^\/firm-documents\/[^/]+\/file$/.test(req.path)));
    if (isAllowedOperatorRead) {
      next();
      return;
    }
    res.status(403).json({
      error:
        'Operator accounts have view-and-export access only. Administrator permissions are required for this action.',
    });
  });

  registerBackupRoutes(router, pool);

  // ---------------------------------------------------------------------------
  // Workspace Users & Role Permissions (Administrator only via RBAC gate)
  // ---------------------------------------------------------------------------
  router.get(
    '/workspace-users',
    asyncHandler(async (req, res) => {
      await ensureUserTotpColumns(pool);
      const workspaceOwnerId = req.authUser!.workspaceOwnerId;
      const [rows] = await pool.query<RowDataPacket[]>(
        `SELECT id, email, full_name, address, phone, role, allowed_clients, allowed_borrowers, photo_data_url, workspace_owner_id, totp_enabled, created_at
         FROM users
         WHERE workspace_owner_id = ? OR id = ?
         ORDER BY (id = ?) DESC, created_at ASC, email ASC`,
        [workspaceOwnerId, workspaceOwnerId, workspaceOwnerId],
      );
      const users: WorkspaceMember[] = rows.map((row) => {
        const id = String(row.id);
        const isPrimaryOwner = id === workspaceOwnerId;
        const role = isPrimaryOwner ? 'Administrator' : coerceUserRole(row.role);
        const rawPhoto = String(row.photo_data_url ?? '');
        return {
          id,
          workspaceOwnerId,
          name: String(row.full_name || '').trim() || (isPrimaryOwner ? 'Primary Administrator' : String(row.email)),
          address: String(row.address ?? ''),
          phone: String(row.phone ?? ''),
          email: String(row.email ?? ''),
          role,
          allowedClients: role === 'Operator' ? normalizeAllowedClients(row.allowed_clients) : [],
          allowedBorrowers:
            role === 'Operator' ? normalizeAllowedBorrowers(row.allowed_borrowers) : [],
          photoDataUrl: isValidPhotoDataUrl(rawPhoto) ? rawPhoto : '',
          isPrimaryOwner,
          totpEnabled: Number(row.totp_enabled) === 1,
        };
      });
      res.setHeader('Cache-Control', 'no-store');
      res.json({ users });
    }),
  );

  router.post(
    '/workspace-users',
    asyncHandler(async (req, res) => {
      await ensureUserTotpColumns(pool);
      const workspaceOwnerId = req.authUser!.workspaceOwnerId;
      const b = req.body ?? {};
      const name = clampString(
        String(b.name ?? '').trim(),
        BLUEPRINT_LIMITS.WorkspaceMember.name.maxLength,
      );
      const address = clampString(
        String(b.address ?? '').trim(),
        BLUEPRINT_LIMITS.WorkspaceMember.address.maxLength,
      );
      const phone = clampString(
        String(b.phone ?? '').trim(),
        BLUEPRINT_LIMITS.WorkspaceMember.phone.maxLength,
      );
      const email = clampString(
        String(b.email ?? '').trim().toLowerCase(),
        BLUEPRINT_LIMITS.WorkspaceMember.email.maxLength,
      );
      const rawRole = String(b.role ?? '').trim();
      const allowedClients =
        rawRole === 'Operator' ? normalizeAllowedClients(b.allowedClients) : [];
      const allowedBorrowers =
        rawRole === 'Operator' ? normalizeAllowedBorrowers(b.allowedBorrowers) : [];
      const password = String(b.password ?? '');

      if (!name) {
        res.status(400).json({ error: 'User Name is required.' });
        return;
      }
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        res.status(400).json({ error: 'Please enter a valid Email ID (e.g. user@shiventerprise.org).' });
        return;
      }
      if (rawRole !== 'Administrator' && rawRole !== 'Operator') {
        res.status(400).json({ error: 'Role must be Administrator or Operator.' });
        return;
      }
      if (password.length < 8) {
        res.status(400).json({ error: 'Initial password must be at least 8 characters long.' });
        return;
      }

      const [existingRows] = await pool.query<RowDataPacket[]>(
        'SELECT id FROM users WHERE LOWER(email) = ? LIMIT 1',
        [email],
      );
      if (existingRows.length > 0) {
        res.status(409).json({ error: 'A user account with this Email ID already exists.' });
        return;
      }

      const rawPhoto = String(b.photoDataUrl ?? '').trim();
      if (rawPhoto && !isValidPhotoDataUrl(rawPhoto)) {
        res.status(400).json({ error: 'Invalid profile picture format or image is too large.' });
        return;
      }
      const photoDataUrl = rawPhoto;

      const id = makeId('usr');
      const passwordHash = hashPassword(password);
      await pool.query(
        `INSERT INTO users
         (id, email, password_hash, email_verified, workspace_owner_id, full_name, address, phone, role, allowed_clients, allowed_borrowers, photo_data_url)
         VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          email,
          passwordHash,
          workspaceOwnerId,
          name,
          address,
          phone,
          rawRole,
          JSON.stringify(allowedClients),
          JSON.stringify(allowedBorrowers),
          photoDataUrl || null,
        ],
      );

      const member: WorkspaceMember = {
        id,
        workspaceOwnerId,
        name,
        address,
        phone,
        email,
        role: rawRole,
        allowedClients,
        allowedBorrowers,
        photoDataUrl,
        isPrimaryOwner: false,
        totpEnabled: false,
      };
      res.status(201).json({ user: member });
    }),
  );

  router.patch(
    '/workspace-users/:id',
    asyncHandler(async (req, res) => {
      await ensureUserTotpColumns(pool);
      const workspaceOwnerId = req.authUser!.workspaceOwnerId;
      const targetId = String(req.params.id ?? '');
      const b = req.body ?? {};
      const name = clampString(
        String(b.name ?? '').trim(),
        BLUEPRINT_LIMITS.WorkspaceMember.name.maxLength,
      );
      const address = clampString(
        String(b.address ?? '').trim(),
        BLUEPRINT_LIMITS.WorkspaceMember.address.maxLength,
      );
      const phone = clampString(
        String(b.phone ?? '').trim(),
        BLUEPRINT_LIMITS.WorkspaceMember.phone.maxLength,
      );
      const rawRole = String(b.role ?? '').trim();
      const allowedClients =
        rawRole === 'Operator' ? normalizeAllowedClients(b.allowedClients) : [];
      const allowedBorrowers =
        rawRole === 'Operator' ? normalizeAllowedBorrowers(b.allowedBorrowers) : [];
      const newPassword = String(b.password ?? '');

      if (!name) {
        res.status(400).json({ error: 'User Name is required.' });
        return;
      }
      if (rawRole !== 'Administrator' && rawRole !== 'Operator') {
        res.status(400).json({ error: 'Role must be Administrator or Operator.' });
        return;
      }
      if (newPassword && newPassword.length < 8) {
        res.status(400).json({ error: 'New password must be at least 8 characters long.' });
        return;
      }

      const [existingRows] = await pool.query<RowDataPacket[]>(
        'SELECT id, role FROM users WHERE id = ? AND (workspace_owner_id = ? OR id = ?) LIMIT 1',
        [targetId, workspaceOwnerId, workspaceOwnerId],
      );
      if (existingRows.length === 0) {
        res.status(404).json({ error: 'Workspace user not found.' });
        return;
      }

      if (targetId === workspaceOwnerId && rawRole !== 'Administrator') {
        res.status(400).json({ error: 'Primary workspace administrator role cannot be changed.' });
        return;
      }
      if (targetId === req.authUser!.uid && rawRole !== req.authUser!.role) {
        res.status(400).json({ error: 'You cannot change your own active role.' });
        return;
      }

      const hasPhotoField = Object.prototype.hasOwnProperty.call(b, 'photoDataUrl');
      const rawPhoto = hasPhotoField ? String(b.photoDataUrl ?? '').trim() : '';
      if (hasPhotoField && rawPhoto && !isValidPhotoDataUrl(rawPhoto)) {
        res.status(400).json({ error: 'Invalid profile picture format or image is too large.' });
        return;
      }

      if (newPassword) {
        if (hasPhotoField) {
          await pool.query(
            'UPDATE users SET full_name = ?, address = ?, phone = ?, role = ?, allowed_clients = ?, allowed_borrowers = ?, photo_data_url = ?, password_hash = ? WHERE id = ?',
            [
              name,
              address,
              phone,
              rawRole,
              JSON.stringify(allowedClients),
              JSON.stringify(allowedBorrowers),
              rawPhoto || null,
              hashPassword(newPassword),
              targetId,
            ],
          );
        } else {
          await pool.query(
            'UPDATE users SET full_name = ?, address = ?, phone = ?, role = ?, allowed_clients = ?, allowed_borrowers = ?, password_hash = ? WHERE id = ?',
            [
              name,
              address,
              phone,
              rawRole,
              JSON.stringify(allowedClients),
              JSON.stringify(allowedBorrowers),
              hashPassword(newPassword),
              targetId,
            ],
          );
        }
      } else if (hasPhotoField) {
        await pool.query(
          'UPDATE users SET full_name = ?, address = ?, phone = ?, role = ?, allowed_clients = ?, allowed_borrowers = ?, photo_data_url = ? WHERE id = ?',
          [
            name,
            address,
            phone,
            rawRole,
            JSON.stringify(allowedClients),
            JSON.stringify(allowedBorrowers),
            rawPhoto || null,
            targetId,
          ],
        );
      } else {
        await pool.query(
          'UPDATE users SET full_name = ?, address = ?, phone = ?, role = ?, allowed_clients = ?, allowed_borrowers = ? WHERE id = ?',
          [
            name,
            address,
            phone,
            rawRole,
            JSON.stringify(allowedClients),
            JSON.stringify(allowedBorrowers),
            targetId,
          ],
        );
      }
      res.json({ ok: true });
    }),
  );

  router.delete(
    '/workspace-users/:id',
    asyncHandler(async (req, res) => {
      await ensureUserTotpColumns(pool);
      const workspaceOwnerId = req.authUser!.workspaceOwnerId;
      const targetId = String(req.params.id ?? '');
      if (targetId === workspaceOwnerId) {
        res.status(400).json({ error: 'Primary workspace administrator cannot be removed.' });
        return;
      }
      if (targetId === req.authUser!.uid) {
        res.status(400).json({ error: 'You cannot delete your own signed-in user account.' });
        return;
      }
      const [result] = await pool.query<ResultSetHeader>(
        'DELETE FROM users WHERE id = ? AND workspace_owner_id = ? AND id <> ?',
        [targetId, workspaceOwnerId, workspaceOwnerId],
      );
      if (result.affectedRows === 0) {
        res.status(404).json({ error: 'Workspace user not found.' });
        return;
      }
      res.json({ ok: true });
    }),
  );

  // ---------------------------------------------------------------------------
  // Full Operations Snapshot (used by useOperationsData hook in MariaDB mode)
  // ---------------------------------------------------------------------------
  router.get(
    '/operations',
    asyncHandler(async (req, res) => {
      const uid = req.authUser!.workspaceOwnerId;

      await ensureProjectBillsTable(pool);
      await ensureBankAccountsTable(pool);
      await ensureBankTransactionsTable(pool);
      await ensurePettyCashTable(pool);
      await ensureGstTdsReceiptsTable(pool);
      await ensureIncomeTaxRecordsTable(pool);
      await ensureLabourCessRecordsTable(pool);

      const [
        [wsRows],
        [woRows],
        [poRows],
        [emdRows],
        [sdRows],
        [invItemRows],
        [labourRows],
        [vendorRows],
        [vtxRows],
        [expRows],
        [pettyCashRows],
        [gstRows],
        [gstTdsRows],
        [incomeTaxRows],
        [labourCessRows],
        [loanRows],
        [loanExpRows],
        [bankAccRows],
        [bankTxRows],
        [docRows],
        [invoiceRows],
        [billRows],
      ] = await Promise.all([
        pool.query<RowDataPacket[]>('SELECT * FROM workspaces WHERE owner_id = ? LIMIT 1', [uid]),
        pool.query<RowDataPacket[]>('SELECT * FROM work_orders WHERE owner_id = ?', [uid]),
        pool.query<RowDataPacket[]>('SELECT * FROM purchase_orders WHERE owner_id = ?', [uid]),
        pool.query<RowDataPacket[]>('SELECT * FROM earnest_money WHERE owner_id = ?', [uid]),
        pool.query<RowDataPacket[]>('SELECT * FROM security_deposits WHERE owner_id = ?', [uid]),
        pool.query<RowDataPacket[]>('SELECT * FROM inventory_items WHERE owner_id = ?', [uid]),
        pool.query<RowDataPacket[]>('SELECT * FROM labour_payments WHERE owner_id = ?', [uid]),
        pool.query<RowDataPacket[]>('SELECT * FROM vendors WHERE owner_id = ?', [uid]),
        pool.query<RowDataPacket[]>('SELECT * FROM vendor_transactions WHERE owner_id = ?', [uid]),
        pool.query<RowDataPacket[]>('SELECT * FROM project_expenses WHERE owner_id = ?', [uid]),
        pool.query<RowDataPacket[]>('SELECT * FROM petty_cash_entries WHERE owner_id = ?', [uid]),
        pool.query<RowDataPacket[]>('SELECT * FROM gst_payments WHERE owner_id = ?', [uid]),
        pool.query<RowDataPacket[]>('SELECT * FROM gst_tds_receipts WHERE owner_id = ?', [uid]),
        pool.query<RowDataPacket[]>('SELECT * FROM income_tax_records WHERE owner_id = ?', [uid]),
        pool.query<RowDataPacket[]>('SELECT * FROM labour_cess_records WHERE owner_id = ?', [uid]),
        pool.query<RowDataPacket[]>('SELECT * FROM loans WHERE owner_id = ?', [uid]),
        pool.query<RowDataPacket[]>('SELECT * FROM loan_expenses WHERE owner_id = ?', [uid]),
        pool.query<RowDataPacket[]>('SELECT * FROM bank_accounts WHERE owner_id = ?', [uid]),
        pool.query<RowDataPacket[]>('SELECT * FROM bank_transactions WHERE owner_id = ? ORDER BY tx_date DESC, created_at DESC', [uid]),
        pool.query<RowDataPacket[]>('SELECT * FROM firm_documents WHERE owner_id = ?', [uid]),
        pool.query<RowDataPacket[]>('SELECT * FROM invoices WHERE owner_id = ?', [uid]),
        pool.query<RowDataPacket[]>('SELECT * FROM project_bills WHERE owner_id = ?', [uid]),
      ]);

      const workspace: WorkspaceProfile | null = wsRows[0]
        ? {
            id: String(wsRows[0].id),
            ownerId: String(wsRows[0].owner_id),
            companyName: String(wsRows[0].company_name ?? 'Shiv Enterprise ERP'),
            companyAddress: String(wsRows[0].company_address ?? ''),
            currencyCode: (wsRows[0].currency_code as CurrencyCode) ?? 'INR',
            seeded: Boolean(wsRows[0].seeded),
            customLoanClientNames: normalizeCustomLoanClientNames(
              parseJsonArray<string>(wsRows[0].custom_loan_client_names),
            ),
          }
        : null;

      const workOrders: WorkOrder[] = woRows.map((d) => ({
        id: String(d.id),
        ownerId: String(d.owner_id),
        workOrderNo: String(d.work_order_no ?? ''),
        workOrderDate: String(d.work_order_date ?? ''),
        poNumber: String(d.po_number ?? ''),
        poDate: String(d.po_date ?? ''),
        title: String(d.title ?? ''),
        clientName: String(d.client_name ?? ''),
        contractValue: Number(d.contract_value ?? 0),
        startDate: String(d.start_date ?? ''),
        targetDate: String(d.target_date ?? ''),
        status: (d.status as WorkOrderStatus) ?? 'Active',
        notes: String(d.notes ?? ''),
        fileName: String(d.file_name ?? ''),
        fileType: String(d.file_type ?? ''),
        fileSize: Number(d.file_size ?? 0),
        hasCloudFile: Boolean(d.has_cloud_file),
        chunkCount: Number(d.chunk_count ?? 0),
        operatorIds: normalizeOperatorIds(parseJsonArray<string>(d.operator_ids)),
        operatorNames: normalizeOperatorNames(parseJsonArray<string>(d.operator_names)),
      }));

      const purchaseOrders: PurchaseOrder[] = poRows.map((d) => ({
        id: String(d.id),
        ownerId: String(d.owner_id),
        workOrderId: String(d.work_order_id ?? ''),
        workOrderNo: String(d.work_order_no ?? ''),
        poNumber: String(d.po_number ?? ''),
        poDate: String(d.po_date ?? ''),
        poAmount: Number(d.po_amount ?? 0),
        description: String(d.description ?? ''),
        status: (d.status as PurchaseOrderStatus) ?? 'Issued',
        operatorIds: normalizeOperatorIds(parseJsonArray<string>(d.operator_ids)),
        operatorNames: normalizeOperatorNames(parseJsonArray<string>(d.operator_names)),
      }));

      const earnestMoney: EarnestMoney[] = emdRows.map((d) => ({
        id: String(d.id),
        ownerId: String(d.owner_id),
        workOrderId: String(d.work_order_id ?? ''),
        workOrderNo: String(d.work_order_no ?? ''),
        instrumentNo: String(d.instrument_no ?? ''),
        depositedAmount: Number(d.deposited_amount ?? 0),
        interestRate: Number(d.interest_rate ?? 0),
        depositDate: String(d.deposit_date ?? ''),
        withdrawnAmount: Number(d.withdrawn_amount ?? 0),
        withdrawalDate: String(d.withdrawal_date ?? ''),
        status: (d.status as EarnestMoneyStatus) ?? 'Held',
        remarks: String(d.remarks ?? ''),
        fileName: String(d.file_name ?? ''),
        fileType: String(d.file_type ?? ''),
        fileSize: Number(d.file_size ?? 0),
        hasCloudFile: Boolean(d.has_cloud_file),
        chunkCount: Number(d.chunk_count ?? 0),
        operatorIds: normalizeOperatorIds(parseJsonArray<string>(d.operator_ids)),
        operatorNames: normalizeOperatorNames(parseJsonArray<string>(d.operator_names)),
      }));

      const securityDeposits: SecurityDeposit[] = sdRows.map((d) => ({
        id: String(d.id),
        ownerId: String(d.owner_id),
        workOrderId: String(d.work_order_id ?? ''),
        workOrderNo: String(d.work_order_no ?? ''),
        poId: String(d.po_id ?? ''),
        poNumber: String(d.po_number ?? ''),
        circleName: coerceCircleName(d.circle_name),
        subDivisionName: String(d.sub_division_name ?? ''),
        commencementDate: String(d.commencement_date ?? ''),
        completionDate: String(d.completion_date ?? ''),
        cbNo: String(d.cb_no ?? ''),
        cbDate: String(d.cb_date ?? ''),
        mbPageNo: String(d.mb_page_no ?? ''),
        totalBillValue: Number(d.total_bill_value ?? 0),
        securityAmount: Number(d.security_amount ?? 0),
        status: (d.status as SecurityDepositStatus) ?? 'Held',
        remarks: String(d.remarks ?? ''),
        operatorIds: normalizeOperatorIds(parseJsonArray<string>(d.operator_ids)),
        operatorNames: normalizeOperatorNames(parseJsonArray<string>(d.operator_names)),
      }));

      const inventoryItems: InventoryItem[] = invItemRows.map((d) => ({
        id: String(d.id),
        ownerId: String(d.owner_id),
        sku: String(d.sku ?? ''),
        name: String(d.name ?? ''),
        category: String(d.category ?? ''),
        unit: String(d.unit ?? ''),
        quantity: Number(d.quantity ?? 0),
        minThreshold: Number(d.min_threshold ?? 0),
        unitCost: Number(d.unit_cost ?? 0),
        workOrderNo: String(d.work_order_no ?? ''),
        lastUpdatedDate: String(d.last_updated_date ?? ''),
        operatorIds: normalizeOperatorIds(parseJsonArray<string>(d.operator_ids)),
        operatorNames: normalizeOperatorNames(parseJsonArray<string>(d.operator_names)),
      }));

      const labourPayments: LabourPayment[] = labourRows.map((d) => {
        const balancePayments = parseJsonArray<Record<string, unknown>>(d.balance_payments).map(
          (item) => ({
            amount: Number(item.amount ?? 0),
            paymentDate: String(item.paymentDate ?? ''),
            voucherNo: String(item.voucherNo ?? ''),
            ...(item.paymentMode ? { paymentMode: coercePaymentMode(item.paymentMode) } : {}),
            ...(item.bankAccountId ? { bankAccountId: String(item.bankAccountId) } : {}),
            ...(item.bankAccountName ? { bankAccountName: String(item.bankAccountName) } : {}),
          }),
        );
        return {
          id: String(d.id),
          ownerId: String(d.owner_id),
          workOrderId: String(d.work_order_id ?? ''),
          workOrderNo: String(d.work_order_no ?? ''),
          workerName: String(d.worker_name ?? ''),
          trade: String(d.trade ?? ''),
          paymentDate: String(d.payment_date ?? ''),
          daysWorked: Number(d.days_worked ?? 0),
          dailyRate: Number(d.daily_rate ?? 0),
          deductions: Number(d.deductions ?? 0),
          totalAmount: Number(d.total_amount ?? 0),
          initialPaid: Number(d.initial_paid ?? 0),
          balancePaidAmount: Number(d.balance_paid_amount ?? 0),
          balancePaymentDate: String(d.balance_payment_date ?? ''),
          balanceVoucherNo: String(d.balance_voucher_no ?? ''),
          balancePayments,
          netPaid: Number(d.net_paid ?? 0),
          balanceAmount: Number(d.balance_amount ?? 0),
          paymentMode: coercePaymentMode(d.payment_mode),
          bankAccountId: String(d.bank_account_id ?? ''),
          bankAccountName: String(d.bank_account_name ?? ''),
          voucherNo: String(d.voucher_no ?? ''),
          operatorIds: normalizeOperatorIds(parseJsonArray<string>(d.operator_ids)),
          operatorNames: normalizeOperatorNames(parseJsonArray<string>(d.operator_names)),
        };
      });

      const vendors: Vendor[] = vendorRows.map((d) => ({
        id: String(d.id),
        ownerId: String(d.owner_id),
        vendorName: String(d.vendor_name ?? ''),
        contactPerson: String(d.contact_person ?? ''),
        phone: String(d.phone ?? ''),
        category: String(d.category ?? ''),
        gstOrTaxId: String(d.gst_or_tax_id ?? ''),
        openingBalance: Number(d.opening_balance ?? 0),
        operatorIds: normalizeOperatorIds(parseJsonArray<string>(d.operator_ids)),
        operatorNames: normalizeOperatorNames(parseJsonArray<string>(d.operator_names)),
      }));

      const vendorTransactions: VendorTransaction[] = vtxRows.map((d) => {
        const txType = (d.tx_type as VendorTxType) ?? 'Purchase';
        const breakdown = deriveVendorPurchaseBreakdown({
          txType,
          amount: Number(d.amount ?? 0),
          baseAmount: typeof d.base_amount === 'number' ? d.base_amount : Number(d.base_amount ?? 0),
          gstAmount: typeof d.gst_amount === 'number' ? d.gst_amount : Number(d.gst_amount ?? 0),
        });
        return {
          id: String(d.id),
          ownerId: String(d.owner_id),
          vendorId: String(d.vendor_id ?? ''),
          vendorName: String(d.vendor_name ?? ''),
          workOrderNo: String(d.work_order_no ?? ''),
          txType,
          txDate: String(d.tx_date ?? ''),
          amount: breakdown.totalAmount,
          baseAmount: breakdown.baseAmount,
          gstAmount: breakdown.gstAmount,
          referenceNo: String(d.reference_no ?? ''),
          paymentMode: String(d.payment_mode ?? 'Credit'),
          bankAccountId: String(d.bank_account_id ?? ''),
          bankAccountName: String(d.bank_account_name ?? ''),
          projectExpenseId: String(d.project_expense_id ?? ''),
          description: String(d.description ?? ''),
          operatorIds: normalizeOperatorIds(parseJsonArray<string>(d.operator_ids)),
          operatorNames: normalizeOperatorNames(parseJsonArray<string>(d.operator_names)),
        };
      });

      const projectExpenses: ProjectExpense[] = expRows.map((d) => ({
        id: String(d.id),
        ownerId: String(d.owner_id),
        workOrderId: String(d.work_order_id ?? ''),
        workOrderNo: String(d.work_order_no ?? ''),
        expenseDate: String(d.expense_date ?? ''),
        category: String(d.category ?? ''),
        title: String(d.title ?? ''),
        paidTo: String(d.paid_to ?? ''),
        amount: Number(d.amount ?? 0),
        paymentMode: coerceProjectExpensePaymentMode(d.payment_mode),
        bankAccountId: String(d.bank_account_id ?? ''),
        bankAccountName: String(d.bank_account_name ?? ''),
        loanId: String(d.loan_id ?? ''),
        borrowerName: String(d.borrower_name ?? ''),
        vendorAllocations: sanitizeProjectExpenseVendorAllocations(d.vendor_allocations),
        status: coerceProjectExpenseStatus(d.status),
        voucherNo: String(d.voucher_no ?? ''),
        remarks: String(d.remarks ?? ''),
        operatorIds: normalizeOperatorIds(parseJsonArray<string>(d.operator_ids)),
        operatorNames: normalizeOperatorNames(parseJsonArray<string>(d.operator_names)),
      }));

      const pettyCashEntries: PettyCashEntry[] = pettyCashRows.map((d) => ({
        id: String(d.id),
        ownerId: String(d.owner_id),
        entryDate: String(d.entry_date ?? ''),
        entryType: (d.entry_type === 'Cash In' ? 'Cash In' : 'Cash Out') as PettyCashEntryType,
        category: String(d.category ?? ''),
        title: String(d.title ?? ''),
        partyName: String(d.party_name ?? ''),
        amount: Number(d.amount ?? 0),
        voucherNo: String(d.voucher_no ?? ''),
        bankAccountId: String(d.bank_account_id ?? ''),
        bankAccountName: String(d.bank_account_name ?? ''),
        loanId: String(d.loan_id ?? ''),
        borrowerName: String(d.borrower_name ?? ''),
        operatorId: String(d.operator_id ?? ''),
        operatorName: String(d.operator_name ?? ''),
        operatorIds: normalizeOperatorIds(parseJsonArray<string>(d.operator_ids)),
        operatorNames: normalizeOperatorNames(parseJsonArray<string>(d.operator_names)),
        remarks: String(d.remarks ?? ''),
      }));

      const gstPayments: GstPayment[] = gstRows.map((d) => ({
        id: String(d.id),
        ownerId: String(d.owner_id),
        workOrderId: String(d.work_order_id ?? ''),
        workOrderNo: String(d.work_order_no ?? ''),
        paymentDate: String(d.payment_date ?? ''),
        amount: Number(d.amount ?? 0),
        paymentMode: coercePaymentMode(d.payment_mode),
        bankAccountId: String(d.bank_account_id ?? ''),
        bankAccountName: String(d.bank_account_name ?? ''),
        challanNo: String(d.challan_no ?? ''),
        remarks: String(d.remarks ?? ''),
        operatorIds: normalizeOperatorIds(parseJsonArray<string>(d.operator_ids)),
        operatorNames: normalizeOperatorNames(parseJsonArray<string>(d.operator_names)),
      }));

      const gstTdsReceipts: GstTdsReceipt[] = gstTdsRows.map((d) => ({
        id: String(d.id),
        ownerId: String(d.owner_id),
        workOrderId: String(d.work_order_id ?? ''),
        workOrderNo: String(d.work_order_no ?? ''),
        invoiceId: String(d.invoice_id ?? ''),
        invoiceNo: String(d.invoice_no ?? ''),
        receivedDate: String(d.received_date ?? ''),
        cgstTdsAmount: Number(d.cgst_tds_amount ?? 0),
        sgstTdsAmount: Number(d.sgst_tds_amount ?? 0),
        amount: Number(d.amount ?? 0),
        portalReferenceNo: String(d.portal_reference_no ?? ''),
        remarks: String(d.remarks ?? ''),
        operatorIds: normalizeOperatorIds(parseJsonArray<string>(d.operator_ids)),
        operatorNames: normalizeOperatorNames(parseJsonArray<string>(d.operator_names)),
      }));

      const incomeTaxRecords: IncomeTaxRecord[] = incomeTaxRows.map((d) => ({
        id: String(d.id),
        ownerId: String(d.owner_id),
        workOrderId: String(d.work_order_id ?? ''),
        workOrderNo: String(d.work_order_no ?? ''),
        recordDate: String(d.record_date ?? ''),
        recordType: (BLUEPRINT_LIMITS.IncomeTaxRecord.recordTypes as readonly string[]).includes(
          String(d.record_type ?? ''),
        )
          ? (d.record_type as IncomeTaxRecordType)
          : 'TDS Deducted (Invoice)',
        financialYear: String(d.financial_year ?? ''),
        challanOrCertNo: String(d.challan_or_cert_no ?? ''),
        panOrTan: String(d.pan_or_tan ?? ''),
        taxableValue: Number(d.taxable_value ?? 0),
        amount: Number(d.amount ?? 0),
        paymentMode: coercePaymentMode(d.payment_mode),
        bankAccountId: String(d.bank_account_id ?? ''),
        bankAccountName: String(d.bank_account_name ?? ''),
        remarks: String(d.remarks ?? ''),
        operatorIds: normalizeOperatorIds(parseJsonArray<string>(d.operator_ids)),
        operatorNames: normalizeOperatorNames(parseJsonArray<string>(d.operator_names)),
      }));

      const labourCessRecords: LabourCessRecord[] = labourCessRows.map((d) => ({
        id: String(d.id),
        ownerId: String(d.owner_id),
        workOrderId: String(d.work_order_id ?? ''),
        workOrderNo: String(d.work_order_no ?? ''),
        recordDate: String(d.record_date ?? ''),
        recordType: (BLUEPRINT_LIMITS.LabourCessRecord.recordTypes as readonly string[]).includes(
          String(d.record_type ?? ''),
        )
          ? (d.record_type as LabourCessRecordType)
          : 'Cess Deducted (Invoice)',
        financialYear: String(d.financial_year ?? ''),
        challanOrRefNo: String(d.challan_or_ref_no ?? ''),
        departmentName: String(d.department_name ?? ''),
        grossBillValue: Number(d.gross_bill_value ?? 0),
        amount: Number(d.amount ?? 0),
        paymentMode: coercePaymentMode(d.payment_mode),
        bankAccountId: String(d.bank_account_id ?? ''),
        bankAccountName: String(d.bank_account_name ?? ''),
        remarks: String(d.remarks ?? ''),
        operatorIds: normalizeOperatorIds(parseJsonArray<string>(d.operator_ids)),
        operatorNames: normalizeOperatorNames(parseJsonArray<string>(d.operator_names)),
      }));

      const loans: Loan[] = loanRows.map((d) => {
        const repayments = parseJsonArray<Record<string, unknown>>(d.repayments).map((r) => ({
          amount: Number(r.amount ?? 0),
          paidDate: String(r.paidDate ?? ''),
          paymentMode: coerceLoanPaymentMode(r.paymentMode),
          ...(r.bankAccountId ? { bankAccountId: String(r.bankAccountId) } : {}),
          ...(r.bankAccountName ? { bankAccountName: String(r.bankAccountName) } : {}),
        }));
        return {
          id: String(d.id),
          ownerId: String(d.owner_id),
          borrowerName: String(d.borrower_name ?? ''),
          loanAmount: Number(d.loan_amount ?? 0),
          loanDate: String(d.loan_date ?? ''),
          customFieldLabel: String(d.custom_field_label ?? ''),
          customFieldValue: String(d.custom_field_value ?? ''),
          paidAmount: Number(d.paid_amount ?? 0),
          paidDate: String(d.paid_date ?? ''),
          paymentMode: coerceLoanPaymentMode(d.payment_mode),
          bankAccountId: String(d.bank_account_id ?? ''),
          bankAccountName: String(d.bank_account_name ?? ''),
          repayments,
          paymentDetails: String(d.payment_details ?? ''),
          status: (d.status as LoanStatus) ?? 'Pending',
          operatorIds: normalizeOperatorIds(parseJsonArray<string>(d.operator_ids)),
          operatorNames: normalizeOperatorNames(parseJsonArray<string>(d.operator_names)),
        };
      });

      const loanExpenses: LoanExpense[] = loanExpRows.map((d) => ({
        id: String(d.id),
        ownerId: String(d.owner_id),
        loanId: String(d.loan_id ?? ''),
        borrowerName: String(d.borrower_name ?? ''),
        workOrderId: String(d.work_order_id ?? ''),
        workOrderNo: String(d.work_order_no ?? ''),
        clientName: String(d.client_name ?? ''),
        expenseDate: String(d.expense_date ?? ''),
        expenseType: (BLUEPRINT_LIMITS.LoanExpense.expenseTypes as readonly string[]).includes(
          String(d.expense_type ?? ''),
        )
          ? (d.expense_type as LoanExpenseType)
          : 'Misc Exp',
        title: String(d.title ?? ''),
        paidTo: String(d.paid_to ?? ''),
        projectExpenseId: String(d.project_expense_id ?? ''),
        vendorId: String(d.vendor_id ?? ''),
        vendorName: String(d.vendor_name ?? ''),
        status: String(d.status ?? '') === 'Unpaid' ? 'Unpaid' : 'Paid',
        amount: Number(d.amount ?? 0),
        paymentMode: coerceLoanPaymentMode(d.payment_mode),
        bankAccountId: String(d.bank_account_id ?? ''),
        bankAccountName: String(d.bank_account_name ?? ''),
        remarks: String(d.remarks ?? ''),
      }));

      const bankAccounts: BankAccount[] = bankAccRows.map((d) => ({
        id: String(d.id),
        ownerId: String(d.owner_id),
        bankName: String(d.bank_name ?? ''),
        accountHolderName: String(d.account_holder_name ?? ''),
        accountNumber: String(d.account_number ?? ''),
        ifscCode: String(d.ifsc_code ?? ''),
        branchName: String(d.branch_name ?? ''),
        accountType: (BLUEPRINT_LIMITS.BankAccount.accountTypes as readonly string[]).includes(
          String(d.account_type ?? ''),
        )
          ? (d.account_type as BankAccountType)
          : 'Current',
        openingBalance: Number(d.opening_balance ?? 0),
        upiId: String(d.upi_id ?? ''),
        status: (BLUEPRINT_LIMITS.BankAccount.statuses as readonly string[]).includes(
          String(d.status ?? ''),
        )
          ? (d.status as BankAccountStatus)
          : 'Active',
        remarks: String(d.remarks ?? ''),
      }));

      const firmDocuments: FirmDocument[] = docRows.map((d) => ({
        id: String(d.id),
        ownerId: String(d.owner_id),
        documentType: String(d.document_type ?? ''),
        documentTitle: String(d.document_title ?? ''),
        documentNumber: String(d.document_number ?? ''),
        issuingAuthority: String(d.issuing_authority ?? ''),
        issueDate: String(d.issue_date ?? ''),
        expiryDate: String(d.expiry_date ?? ''),
        fileName: String(d.file_name ?? ''),
        fileType: String(d.file_type ?? 'application/pdf'),
        fileSize: Number(d.file_size ?? 0),
        hasLocalFile: Boolean(d.has_local_file),
        hasCloudFile: Boolean(d.has_cloud_file),
        chunkCount: Number(d.chunk_count ?? 0),
        remarks: String(d.remarks ?? ''),
      }));

      const invoices: Invoice[] = invoiceRows.map((d) => {
        const items: InvoiceItem[] = parseJsonArray<Record<string, unknown>>(d.items).map((it) => ({
          description: String(it.description ?? ''),
          sac: String(it.sac ?? ''),
          taxableAmount: Number(it.taxableAmount ?? 0),
          cgstRate: Number(it.cgstRate ?? 0),
          cgstAmount: Number(it.cgstAmount ?? 0),
          sgstRate: Number(it.sgstRate ?? 0),
          sgstAmount: Number(it.sgstAmount ?? 0),
          lineTotal: Number(it.lineTotal ?? 0),
        }));
        const rawHoldStatus = String(d.gst_hold_status ?? 'None');
        const gstHoldStatus: InvoiceGstHoldStatus =
          rawHoldStatus === 'Held' || rawHoldStatus === 'Released' ? rawHoldStatus : 'None';
        return {
          id: String(d.id),
          ownerId: String(d.owner_id),
          workOrderId: String(d.work_order_id ?? ''),
          workOrderNo: String(d.work_order_no ?? ''),
          invoiceNo: String(d.invoice_no ?? ''),
          invoiceDate: String(d.invoice_date ?? ''),
          supplierName: String(d.supplier_name ?? ''),
          supplierAddress: String(d.supplier_address ?? ''),
          supplierGstin: String(d.supplier_gstin ?? ''),
          supplierPan: String(d.supplier_pan ?? ''),
          supplierState: String(d.supplier_state ?? ''),
          supplierStateCode: String(d.supplier_state_code ?? ''),
          supplierContact: String(d.supplier_contact ?? ''),
          billedToName: String(d.billed_to_name ?? ''),
          billedToAddress: String(d.billed_to_address ?? ''),
          billedToGstin: String(d.billed_to_gstin ?? ''),
          billedToPan: String(d.billed_to_pan ?? ''),
          buyersOrderNo: String(d.buyers_order_no ?? ''),
          buyersOrderDate: String(d.buyers_order_date ?? ''),
          mbNo: String(d.mb_no ?? ''),
          pageNo: String(d.page_no ?? ''),
          receiptVoucherNo: String(d.receipt_voucher_no ?? ''),
          receiptVoucherDate: String(d.receipt_voucher_date ?? ''),
          dateOfCompletion: String(d.date_of_completion ?? ''),
          poNo: String(d.po_no ?? ''),
          poDate: String(d.po_date ?? ''),
          items,
          totalTaxableAmount: Number(d.total_taxable_amount ?? 0),
          totalCgstAmount: Number(d.total_cgst_amount ?? 0),
          totalSgstAmount: Number(d.total_sgst_amount ?? 0),
          totalInvoiceValue: Number(d.total_invoice_value ?? 0),
          roundedOffTotal: Number(d.rounded_off_total ?? 0),
          amountInWords: String(d.amount_in_words ?? ''),
          bankName: String(d.bank_name ?? ''),
          bankAccountNo: String(d.bank_account_no ?? ''),
          bankIfsc: String(d.bank_ifsc ?? ''),
          jurisdictionNote: String(d.jurisdiction_note ?? ''),
          certificationNote: String(d.certification_note ?? ''),
          status: (d.status as InvoiceStatus) ?? 'Draft',
          gstHoldStatus,
          gstHoldAmount: Number(d.gst_hold_amount ?? 0),
          gstReleasedDate: String(d.gst_released_date ?? ''),
          gstReleasedBankAccountId: String(d.gst_released_bank_account_id ?? ''),
          gstReleasedBankName: String(d.gst_released_bank_name ?? ''),
          operatorIds: normalizeOperatorIds(parseJsonArray<string>(d.operator_ids)),
          operatorNames: normalizeOperatorNames(parseJsonArray<string>(d.operator_names)),
        };
      });

      const projectBills: ProjectBill[] = billRows.map((d) => {
        const items: ProjectBillItem[] = parseJsonArray<Record<string, unknown>>(d.items).map(
          (it, idx) => ({
            slNo: String(it.slNo ?? idx + 1),
            description: String(it.description ?? ''),
            bookNo: String(it.bookNo ?? ''),
            pageNo: String(it.pageNo ?? ''),
            unit: String(it.unit ?? ''),
            qty: Number(it.qty ?? 0),
            supplyUnitPrice: Number(it.supplyUnitPrice ?? 0),
            supplyTotalAmount: Number(it.supplyTotalAmount ?? 0),
            erectionUnitPrice: Number(it.erectionUnitPrice ?? 0),
            erectionTotalAmount: Number(it.erectionTotalAmount ?? 0),
            totalAmount: Number(it.totalAmount ?? 0),
          }),
        );
        return {
          id: String(d.id),
          ownerId: String(d.owner_id),
          workOrderId: String(d.work_order_id ?? ''),
          nameOfWork: String(d.name_of_work ?? ''),
          contractorName: String(d.contractor_name ?? DEFAULT_BILL_PROFILE.contractorName),
          workOrderNo: String(d.work_order_no ?? ''),
          gstNo: String(d.gst_no ?? DEFAULT_BILL_PROFILE.gstNo),
          billNo: String(d.bill_no ?? ''),
          poNo: String(d.po_no ?? ''),
          bookNo: String(d.book_no ?? ''),
          pageNo: String(d.page_no ?? ''),
          items,
          subTotal: Number(d.sub_total ?? 0),
          cgstRate: Number(d.cgst_rate ?? DEFAULT_BILL_PROFILE.defaultCgstRate),
          cgstAmount: Number(d.cgst_amount ?? 0),
          sgstRate: Number(d.sgst_rate ?? DEFAULT_BILL_PROFILE.defaultSgstRate),
          sgstAmount: Number(d.sgst_amount ?? 0),
          totalAmount: Number(d.total_amount ?? 0),
          roundedOffTotal: Number(d.rounded_off_total ?? 0),
          amountInWords: String(d.amount_in_words ?? ''),
        };
      });

      const bankTransactions: BankTransaction[] = bankTxRows.map((d) => ({
        id: String(d.id),
        ownerId: String(d.owner_id),
        bankAccountId: String(d.bank_account_id ?? ''),
        bankAccountName: String(d.bank_account_name ?? ''),
        txDate: String(d.tx_date ?? ''),
        txType: d.tx_type === 'Debit' ? 'Debit' : 'Credit',
        amount: Number(d.amount ?? 0),
        paymentMode: (BLUEPRINT_LIMITS.BankTransaction.paymentModes as readonly string[]).includes(
          String(d.payment_mode ?? ''),
        )
          ? (d.payment_mode as PaymentMode)
          : 'Bank Transfer',
        referenceNo: String(d.reference_no ?? ''),
        description: String(d.description ?? ''),
        balanceAfter: Number(d.balance_after ?? 0),
        operatorIds: normalizeBankTxOperatorIds(parseJsonArray<string>(d.operator_ids)),
        operatorNames: normalizeBankTxOperatorNames(parseJsonArray<string>(d.operator_names)),
      }));

      const operatorIdentity =
        req.authUser!.role === 'Operator'
          ? { uid: req.authUser!.uid, fullName: req.authUser!.fullName }
          : undefined;

      const payload = {
        workspace,
        workOrders,
        purchaseOrders,
        earnestMoney,
        securityDeposits,
        inventoryItems,
        labourPayments,
        vendors,
        vendorTransactions,
        gstPayments,
        gstTdsReceipts,
        incomeTaxRecords,
        labourCessRecords,
        projectExpenses,
        pettyCashEntries,
        loans,
        loanExpenses,
        bankAccounts,
        bankTransactions:
          operatorIdentity !== undefined
            ? bankTransactions.filter((tx) => matchesOperatorBankTransaction(tx, operatorIdentity))
            : bankTransactions,
        firmDocuments,
        invoices,
        projectBills,
      };
      const scopedPayload = isClientRestrictedOperator(
        req.authUser!.role,
        req.authUser!.allowedClients,
        req.authUser!.allowedBorrowers,
      )
        ? filterOperationsByAllowedClients(
            payload,
            req.authUser!.allowedClients,
            req.authUser!.allowedBorrowers,
            operatorIdentity,
          )
        : operatorIdentity !== undefined
          ? filterOperationsByOperatorAssignments(payload, operatorIdentity)
          : payload;
      res.setHeader('Cache-Control', 'no-store');
      res.json(scopedPayload);
    }),
  );

  // ---------------------------------------------------------------------------
  // Workspace Profile
  // ---------------------------------------------------------------------------
  router.put(
    '/workspace',
    asyncHandler(async (req, res) => {
      const uid = req.authUser!.workspaceOwnerId;
      const companyName =
        clampString(
          String(req.body?.companyName ?? ''),
          BLUEPRINT_LIMITS.WorkspaceProfile.companyName.maxLength,
        ) || 'Shiv Enterprise ERP';
      const companyAddress = clampString(
        String(req.body?.companyAddress ?? ''),
        BLUEPRINT_LIMITS.WorkspaceProfile.companyAddress.maxLength,
      );
      const currencyCode = BLUEPRINT_LIMITS.WorkspaceProfile.currencyCodes.includes(
        req.body?.currencyCode as CurrencyCode,
      )
        ? (req.body.currencyCode as CurrencyCode)
        : 'INR';
      const seeded = req.body?.seeded ? 1 : 0;

      await pool.query(
        `INSERT INTO workspaces (id, owner_id, company_name, company_address, currency_code, seeded)
         VALUES (?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           company_name = VALUES(company_name),
           company_address = VALUES(company_address),
           currency_code = VALUES(currency_code)`,
        [uid, uid, companyName, companyAddress, currencyCode, seeded],
      );
      res.json({ ok: true });
    }),
  );

  router.patch(
    '/workspace/custom-loan-clients',
    asyncHandler(async (req, res) => {
      const uid = req.authUser!.workspaceOwnerId;
      const customLoanClientNames = normalizeCustomLoanClientNames(req.body?.customLoanClientNames);
      await pool.query(
        `INSERT INTO workspaces (id, owner_id, company_name, company_address, currency_code, seeded, custom_loan_client_names)
         VALUES (?, ?, 'Shiv Enterprise ERP', '', 'INR', 0, ?)
         ON DUPLICATE KEY UPDATE custom_loan_client_names = VALUES(custom_loan_client_names)`,
        [uid, uid, JSON.stringify(customLoanClientNames)],
      );
      res.json({ ok: true, customLoanClientNames });
    }),
  );

  const operatorCollectionTableMap: Record<string, string> = {
    'work-orders': 'work_orders',
    'purchase-orders': 'purchase_orders',
    'earnest-money': 'earnest_money',
    'security-deposits': 'security_deposits',
    inventory: 'inventory_items',
    'inventory-items': 'inventory_items',
    'labour-payments': 'labour_payments',
    vendors: 'vendors',
    'vendor-transactions': 'vendor_transactions',
    'gst-payments': 'gst_payments',
    'gst-tds-receipts': 'gst_tds_receipts',
    'income-tax-records': 'income_tax_records',
    'labour-cess-records': 'labour_cess_records',
    'project-expenses': 'project_expenses',
    invoices: 'invoices',
    loans: 'loans',
    'petty-cash': 'petty_cash_entries',
  };

  router.patch(
    '/:collection/:id/operators',
    asyncHandler(async (req, res) => {
      const table = operatorCollectionTableMap[String(req.params.collection ?? '')];
      if (!table) {
        res.status(404).json({ error: 'Unknown operator assignment collection.' });
        return;
      }
      const uid = req.authUser!.workspaceOwnerId;
      const operatorIds = normalizeOperatorIds(req.body?.operatorIds);
      const operatorNames = normalizeOperatorNames(req.body?.operatorNames);
      const [result] = await pool.query<ResultSetHeader>(
        `UPDATE ${table} SET operator_ids = ?, operator_names = ? WHERE id = ? AND owner_id = ?`,
        [JSON.stringify(operatorIds), JSON.stringify(operatorNames), req.params.id, uid],
      );
      if (result.affectedRows === 0) {
        res.status(404).json({ error: 'Record not found.' });
        return;
      }
      res.json({ ok: true, operatorIds, operatorNames });
    }),
  );

  // ---------------------------------------------------------------------------
  // Work Orders
  // ---------------------------------------------------------------------------
  router.post(
    '/work-orders',
    asyncHandler(async (req, res) => {
      const uid = req.authUser!.workspaceOwnerId;
      const b = req.body ?? {};
      if (!isValidDateStr(String(b.workOrderDate ?? '')) || !isValidDateStr(String(b.startDate ?? '')) || !isValidDateStr(String(b.targetDate ?? ''))) {
        res.status(400).json({ error: 'Work Order Date, Start Date, and Target Date must use YYYY-MM-DD format.' });
        return;
      }
      if (!isValidOptionalDateStr(String(b.poDate ?? ''))) {
        res.status(400).json({ error: 'P.O. Date must use YYYY-MM-DD format.' });
        return;
      }
      const id = makeId('wo');
      await pool.query(
        `INSERT INTO work_orders
         (id, owner_id, work_order_no, work_order_date, po_number, po_date, title, client_name, contract_value, start_date, target_date, status, notes, file_name, file_type, file_size, has_cloud_file, chunk_count, operator_ids, operator_names)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          uid,
          clampString(String(b.workOrderNo ?? ''), BLUEPRINT_LIMITS.WorkOrder.workOrderNo.maxLength),
          String(b.workOrderDate),
          clampString(String(b.poNumber ?? ''), BLUEPRINT_LIMITS.WorkOrder.poNumber.maxLength),
          String(b.poDate ?? ''),
          clampString(String(b.title ?? ''), BLUEPRINT_LIMITS.WorkOrder.title.maxLength),
          clampString(String(b.clientName ?? ''), BLUEPRINT_LIMITS.WorkOrder.clientName.maxLength),
          toNonNegNumber(b.contractValue),
          String(b.startDate),
          String(b.targetDate),
          String(b.status ?? 'Active'),
          clampString(String(b.notes ?? ''), BLUEPRINT_LIMITS.WorkOrder.notes.maxLength),
          clampString(String(b.fileName ?? ''), BLUEPRINT_LIMITS.FirmDocument.fileName.maxLength),
          clampString(String(b.fileType ?? ''), BLUEPRINT_LIMITS.FirmDocument.fileType.maxLength),
          toNonNegNumber(b.fileSize ?? 0),
          0,
          0,
          JSON.stringify(normalizeOperatorIds(b.operatorIds)),
          JSON.stringify(normalizeOperatorNames(b.operatorNames)),
        ],
      );
      res.status(201).json({ id });
    }),
  );

  router.post(
    '/work-orders/:id/file',
    asyncHandler(async (req, res) => {
      const uid = req.authUser!.workspaceOwnerId;
      const woId = String(req.params.id);
      const dataBase64 = String(req.body?.dataBase64 ?? '');
      if (!dataBase64) {
        res.status(400).json({ error: 'Missing file payload.' });
        return;
      }
      const buffer = Buffer.from(dataBase64, 'base64');
      if (buffer.length === 0) {
        res.status(400).json({ error: 'Uploaded PDF file is empty.' });
        return;
      }
      if (buffer.length > BLUEPRINT_LIMITS.FirmDocument.maxFileBytes) {
        res.status(400).json({ error: 'Work Order PDF must be 25 MB or less.' });
        return;
      }

      const [ownerRows] = await pool.query<RowDataPacket[]>(
        'SELECT id FROM work_orders WHERE id = ? AND owner_id = ? LIMIT 1',
        [woId, uid],
      );
      if (!ownerRows[0]) {
        res.status(404).json({ error: 'Work order record not found.' });
        return;
      }

      const fileName = clampString(String(req.body?.fileName ?? 'work-order.pdf'), 200);
      const fileType = clampString(String(req.body?.fileType ?? 'application/pdf'), 100);

      await pool.query(
        `INSERT INTO firm_document_files (doc_id, owner_id, file_name, file_type, file_size, file_data)
         VALUES (?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           file_name = VALUES(file_name),
           file_type = VALUES(file_type),
           file_size = VALUES(file_size),
           file_data = VALUES(file_data)`,
        [woId, uid, fileName, fileType, buffer.length, buffer],
      );
      await pool.query(
        'UPDATE work_orders SET file_name = ?, file_type = ?, file_size = ?, has_cloud_file = 1, chunk_count = 1 WHERE id = ? AND owner_id = ?',
        [fileName, fileType, buffer.length, woId, uid],
      );
      res.json({ ok: true, chunkCount: 1, fileSize: buffer.length });
    }),
  );

  router.get(
    '/work-orders/:id/file',
    asyncHandler(async (req, res) => {
      const uid = req.authUser!.workspaceOwnerId;
      const [rows] = await pool.query<RowDataPacket[]>(
        'SELECT file_name, file_type, file_data FROM firm_document_files WHERE doc_id = ? AND owner_id = ? LIMIT 1',
        [req.params.id, uid],
      );
      const row = rows[0];
      if (!row || !row.file_data) {
        res.status(404).json({ error: 'Work order PDF document not found.' });
        return;
      }
      const fileType = String(row.file_type || 'application/pdf');
      const fileName = String(row.file_name || 'work-order.pdf').replace(/["\r\n]/g, '');
      res.setHeader('Content-Type', fileType);
      res.setHeader('Content-Disposition', `inline; filename="${fileName}"`);
      res.send(row.file_data);
    }),
  );

  router.patch(
    '/work-orders/:id',
    asyncHandler(async (req, res) => {
      const uid = req.authUser!.workspaceOwnerId;
      const b = req.body ?? {};
      if (!isValidDateStr(String(b.workOrderDate ?? '')) || !isValidDateStr(String(b.startDate ?? '')) || !isValidDateStr(String(b.targetDate ?? ''))) {
        res.status(400).json({ error: 'Work Order Date, Start Date, and Target Date must use YYYY-MM-DD format.' });
        return;
      }
      if (!isValidOptionalDateStr(String(b.poDate ?? ''))) {
        res.status(400).json({ error: 'P.O. Date must use YYYY-MM-DD format.' });
        return;
      }
      const hasOps = Object.prototype.hasOwnProperty.call(b, 'operatorIds') || Object.prototype.hasOwnProperty.call(b, 'operatorNames');
      const [result] = await pool.query<ResultSetHeader>(
        `UPDATE work_orders SET
          work_order_date = ?, po_number = ?, po_date = ?, title = ?, client_name = ?,
          contract_value = ?, start_date = ?, target_date = ?, status = ?, notes = ?,
          operator_ids = COALESCE(?, operator_ids), operator_names = COALESCE(?, operator_names)
         WHERE id = ? AND owner_id = ?`,
        [
          String(b.workOrderDate),
          clampString(String(b.poNumber ?? ''), BLUEPRINT_LIMITS.WorkOrder.poNumber.maxLength),
          String(b.poDate ?? ''),
          clampString(String(b.title ?? ''), BLUEPRINT_LIMITS.WorkOrder.title.maxLength),
          clampString(String(b.clientName ?? ''), BLUEPRINT_LIMITS.WorkOrder.clientName.maxLength),
          toNonNegNumber(b.contractValue),
          String(b.startDate),
          String(b.targetDate),
          String(b.status ?? 'Active'),
          clampString(String(b.notes ?? ''), BLUEPRINT_LIMITS.WorkOrder.notes.maxLength),
          hasOps ? JSON.stringify(normalizeOperatorIds(b.operatorIds)) : null,
          hasOps ? JSON.stringify(normalizeOperatorNames(b.operatorNames)) : null,
          req.params.id,
          uid,
        ],
      );
      if (result.affectedRows === 0) {
        res.status(404).json({ error: 'Work order not found.' });
        return;
      }
      res.json({ ok: true });
    }),
  );

  router.patch(
    '/work-orders/:id/status',
    asyncHandler(async (req, res) => {
      const uid = req.authUser!.workspaceOwnerId;
      const [result] = await pool.query<ResultSetHeader>(
        'UPDATE work_orders SET status = ? WHERE id = ? AND owner_id = ?',
        [String(req.body?.status ?? 'Active'), req.params.id, uid],
      );
      if (result.affectedRows === 0) {
        res.status(404).json({ error: 'Work order not found.' });
        return;
      }
      res.json({ ok: true });
    }),
  );

  router.delete(
    '/work-orders/:id',
    asyncHandler(async (req, res) => {
      const uid = req.authUser!.workspaceOwnerId;
      await pool.query('DELETE FROM firm_document_files WHERE doc_id = ? AND owner_id = ?', [
        req.params.id,
        uid,
      ]);
      await pool.query('DELETE FROM work_orders WHERE id = ? AND owner_id = ?', [
        req.params.id,
        uid,
      ]);
      res.json({ ok: true });
    }),
  );

  // ---------------------------------------------------------------------------
  // Purchase Orders
  // ---------------------------------------------------------------------------
  router.post(
    '/purchase-orders',
    asyncHandler(async (req, res) => {
      const uid = req.authUser!.workspaceOwnerId;
      const b = req.body ?? {};
      const id = makeId('po');
      await pool.query(
        `INSERT INTO purchase_orders
         (id, owner_id, work_order_id, work_order_no, po_number, po_date, po_amount, description, status, operator_ids, operator_names)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          uid,
          String(b.workOrderId ?? ''),
          clampString(String(b.workOrderNo ?? ''), BLUEPRINT_LIMITS.PurchaseOrder.workOrderNo.maxLength),
          clampString(String(b.poNumber ?? ''), BLUEPRINT_LIMITS.PurchaseOrder.poNumber.maxLength),
          String(b.poDate ?? ''),
          toNonNegNumber(b.poAmount),
          clampString(String(b.description ?? ''), BLUEPRINT_LIMITS.PurchaseOrder.description.maxLength),
          String(b.status ?? 'Issued'),
          JSON.stringify(normalizeOperatorIds(b.operatorIds)),
          JSON.stringify(normalizeOperatorNames(b.operatorNames)),
        ],
      );
      res.status(201).json({ id });
    }),
  );

  router.patch(
    '/purchase-orders/:id',
    asyncHandler(async (req, res) => {
      const uid = req.authUser!.workspaceOwnerId;
      const b = req.body ?? {};
      const hasOps = Object.prototype.hasOwnProperty.call(b, 'operatorIds') || Object.prototype.hasOwnProperty.call(b, 'operatorNames');
      const [result] = await pool.query<ResultSetHeader>(
        `UPDATE purchase_orders SET po_number = ?, po_date = ?, po_amount = ?, description = ?, status = ?,
           operator_ids = COALESCE(?, operator_ids), operator_names = COALESCE(?, operator_names)
         WHERE id = ? AND owner_id = ?`,
        [
          clampString(String(b.poNumber ?? ''), BLUEPRINT_LIMITS.PurchaseOrder.poNumber.maxLength),
          String(b.poDate ?? ''),
          toNonNegNumber(b.poAmount),
          clampString(String(b.description ?? ''), BLUEPRINT_LIMITS.PurchaseOrder.description.maxLength),
          String(b.status ?? 'Issued'),
          hasOps ? JSON.stringify(normalizeOperatorIds(b.operatorIds)) : null,
          hasOps ? JSON.stringify(normalizeOperatorNames(b.operatorNames)) : null,
          req.params.id,
          uid,
        ],
      );
      if (result.affectedRows === 0) {
        res.status(404).json({ error: 'Purchase order not found.' });
        return;
      }
      res.json({ ok: true });
    }),
  );

  router.patch(
    '/purchase-orders/:id/status',
    asyncHandler(async (req, res) => {
      await pool.query('UPDATE purchase_orders SET status = ? WHERE id = ? AND owner_id = ?', [
        String(req.body?.status ?? 'Issued'),
        req.params.id,
        req.authUser!.workspaceOwnerId,
      ]);
      res.json({ ok: true });
    }),
  );

  router.delete(
    '/purchase-orders/:id',
    asyncHandler(async (req, res) => {
      await pool.query('DELETE FROM purchase_orders WHERE id = ? AND owner_id = ?', [
        req.params.id,
        req.authUser!.workspaceOwnerId,
      ]);
      res.json({ ok: true });
    }),
  );

  // ---------------------------------------------------------------------------
  // Earnest Money
  // ---------------------------------------------------------------------------
  router.post(
    '/earnest-money',
    asyncHandler(async (req, res) => {
      const uid = req.authUser!.workspaceOwnerId;
      const b = req.body ?? {};
      const deposited = toNonNegNumber(b.depositedAmount);
      const interestRate = Math.min(100, Math.round(toNonNegNumber(b.interestRate ?? 0) * 100) / 100);
      const withdrawn = Math.min(deposited, toNonNegNumber(b.withdrawnAmount));
      if (!isValidDateStr(String(b.depositDate ?? '')) || !isValidOptionalDateStr(String(b.withdrawalDate ?? ''))) {
        res.status(400).json({ error: 'Invalid date format.' });
        return;
      }
      const id = makeId('emd');
      await pool.query(
        `INSERT INTO earnest_money
         (id, owner_id, work_order_id, work_order_no, instrument_no, deposited_amount, interest_rate, deposit_date, withdrawn_amount, withdrawal_date, status, remarks, file_name, file_type, file_size, has_cloud_file, chunk_count, operator_ids, operator_names)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          uid,
          String(b.workOrderId ?? ''),
          clampString(String(b.workOrderNo ?? ''), BLUEPRINT_LIMITS.EarnestMoney.workOrderNo.maxLength),
          clampString(String(b.instrumentNo ?? ''), BLUEPRINT_LIMITS.EarnestMoney.instrumentNo.maxLength),
          deposited,
          interestRate,
          String(b.depositDate),
          withdrawn,
          String(b.withdrawalDate ?? ''),
          String(b.status ?? 'Held'),
          clampString(String(b.remarks ?? ''), BLUEPRINT_LIMITS.EarnestMoney.remarks.maxLength),
          clampString(String(b.fileName ?? ''), BLUEPRINT_LIMITS.FirmDocument.fileName.maxLength),
          clampString(String(b.fileType ?? ''), BLUEPRINT_LIMITS.FirmDocument.fileType.maxLength),
          toNonNegNumber(b.fileSize ?? 0),
          0,
          0,
          JSON.stringify(normalizeOperatorIds(b.operatorIds)),
          JSON.stringify(normalizeOperatorNames(b.operatorNames)),
        ],
      );
      res.status(201).json({ id });
    }),
  );

  router.post(
    '/earnest-money/:id/file',
    asyncHandler(async (req, res) => {
      const uid = req.authUser!.workspaceOwnerId;
      const emdId = String(req.params.id);
      const dataBase64 = String(req.body?.dataBase64 ?? '');
      if (!dataBase64) {
        res.status(400).json({ error: 'Missing file payload.' });
        return;
      }
      const buffer = Buffer.from(dataBase64, 'base64');
      if (buffer.length === 0) {
        res.status(400).json({ error: 'Uploaded PDF file is empty.' });
        return;
      }
      if (buffer.length > BLUEPRINT_LIMITS.FirmDocument.maxFileBytes) {
        res.status(400).json({ error: 'EMD Copy PDF must be 25 MB or less.' });
        return;
      }

      const [ownerRows] = await pool.query<RowDataPacket[]>(
        'SELECT id FROM earnest_money WHERE id = ? AND owner_id = ? LIMIT 1',
        [emdId, uid],
      );
      if (!ownerRows[0]) {
        res.status(404).json({ error: 'Earnest money record not found.' });
        return;
      }

      const fileName = clampString(String(req.body?.fileName ?? 'emd-copy.pdf'), 200);
      const fileType = clampString(String(req.body?.fileType ?? 'application/pdf'), 100);

      await pool.query(
        `INSERT INTO firm_document_files (doc_id, owner_id, file_name, file_type, file_size, file_data)
         VALUES (?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           file_name = VALUES(file_name),
           file_type = VALUES(file_type),
           file_size = VALUES(file_size),
           file_data = VALUES(file_data)`,
        [emdId, uid, fileName, fileType, buffer.length, buffer],
      );
      await pool.query(
        'UPDATE earnest_money SET file_name = ?, file_type = ?, file_size = ?, has_cloud_file = 1, chunk_count = 1 WHERE id = ? AND owner_id = ?',
        [fileName, fileType, buffer.length, emdId, uid],
      );
      res.json({ ok: true, chunkCount: 1, fileSize: buffer.length });
    }),
  );

  router.get(
    '/earnest-money/:id/file',
    asyncHandler(async (req, res) => {
      const uid = req.authUser!.workspaceOwnerId;
      const [rows] = await pool.query<RowDataPacket[]>(
        'SELECT file_name, file_type, file_data FROM firm_document_files WHERE doc_id = ? AND owner_id = ? LIMIT 1',
        [req.params.id, uid],
      );
      const row = rows[0];
      if (!row || !row.file_data) {
        res.status(404).json({ error: 'EMD PDF copy not found.' });
        return;
      }
      const fileType = String(row.file_type || 'application/pdf');
      const fileName = String(row.file_name || 'emd-copy.pdf').replace(/["\r\n]/g, '');
      res.setHeader('Content-Type', fileType);
      res.setHeader('Content-Disposition', `inline; filename="${fileName}"`);
      res.send(row.file_data);
    }),
  );

  router.patch(
    '/earnest-money/:id',
    asyncHandler(async (req, res) => {
      const b = req.body ?? {};
      const hasOps = Object.prototype.hasOwnProperty.call(b, 'operatorIds') || Object.prototype.hasOwnProperty.call(b, 'operatorNames');
      await pool.query(
        `UPDATE earnest_money SET withdrawn_amount = ?, withdrawal_date = ?, status = ?, remarks = ?,
           operator_ids = COALESCE(?, operator_ids), operator_names = COALESCE(?, operator_names)
         WHERE id = ? AND owner_id = ?`,
        [
          toNonNegNumber(b.withdrawnAmount),
          String(b.withdrawalDate ?? ''),
          String(b.status ?? 'Held'),
          clampString(String(b.remarks ?? ''), BLUEPRINT_LIMITS.EarnestMoney.remarks.maxLength),
          hasOps ? JSON.stringify(normalizeOperatorIds(b.operatorIds)) : null,
          hasOps ? JSON.stringify(normalizeOperatorNames(b.operatorNames)) : null,
          req.params.id,
          req.authUser!.workspaceOwnerId,
        ],
      );
      res.json({ ok: true });
    }),
  );

  router.delete(
    '/earnest-money/:id',
    asyncHandler(async (req, res) => {
      const uid = req.authUser!.workspaceOwnerId;
      await pool.query('DELETE FROM firm_document_files WHERE doc_id = ? AND owner_id = ?', [
        req.params.id,
        uid,
      ]);
      await pool.query('DELETE FROM earnest_money WHERE id = ? AND owner_id = ?', [
        req.params.id,
        uid,
      ]);
      res.json({ ok: true });
    }),
  );

  // ---------------------------------------------------------------------------
  // Security Deposits
  // ---------------------------------------------------------------------------
  router.post(
    '/security-deposits',
    asyncHandler(async (req, res) => {
      const uid = req.authUser!.workspaceOwnerId;
      const b = req.body ?? {};
      if (
        !isValidOptionalDateStr(String(b.commencementDate ?? '')) ||
        !isValidOptionalDateStr(String(b.completionDate ?? '')) ||
        !isValidOptionalDateStr(String(b.cbDate ?? ''))
      ) {
        res.status(400).json({ error: 'Dates must use YYYY-MM-DD format.' });
        return;
      }
      const totalBillValue = toNonNegNumber(b.totalBillValue);
      const securityAmount = calculateSecurityAmount(totalBillValue);
      const id = makeId('sd');
      await pool.query(
        `INSERT INTO security_deposits
         (id, owner_id, work_order_id, work_order_no, po_id, po_number, circle_name, sub_division_name, commencement_date, completion_date, cb_no, cb_date, mb_page_no, total_bill_value, security_amount, status, remarks, operator_ids, operator_names)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          uid,
          String(b.workOrderId ?? ''),
          clampString(String(b.workOrderNo ?? ''), BLUEPRINT_LIMITS.SecurityDeposit.workOrderNo.maxLength),
          String(b.poId ?? ''),
          clampString(String(b.poNumber ?? ''), BLUEPRINT_LIMITS.SecurityDeposit.poNumber.maxLength),
          coerceCircleName(b.circleName),
          clampString(String(b.subDivisionName ?? ''), BLUEPRINT_LIMITS.SecurityDeposit.subDivisionName.maxLength),
          String(b.commencementDate ?? ''),
          String(b.completionDate ?? ''),
          clampString(String(b.cbNo ?? ''), BLUEPRINT_LIMITS.SecurityDeposit.cbNo.maxLength),
          String(b.cbDate ?? ''),
          clampString(String(b.mbPageNo ?? ''), BLUEPRINT_LIMITS.SecurityDeposit.mbPageNo.maxLength),
          totalBillValue,
          securityAmount,
          String(b.status ?? 'Held'),
          clampString(String(b.remarks ?? ''), BLUEPRINT_LIMITS.SecurityDeposit.remarks.maxLength),
          JSON.stringify(normalizeOperatorIds(b.operatorIds)),
          JSON.stringify(normalizeOperatorNames(b.operatorNames)),
        ],
      );
      res.status(201).json({ id });
    }),
  );

  router.patch(
    '/security-deposits/:id/status',
    asyncHandler(async (req, res) => {
      await pool.query(
        'UPDATE security_deposits SET status = ?, remarks = ? WHERE id = ? AND owner_id = ?',
        [
          String(req.body?.status ?? 'Held'),
          clampString(String(req.body?.remarks ?? ''), BLUEPRINT_LIMITS.SecurityDeposit.remarks.maxLength),
          req.params.id,
          req.authUser!.workspaceOwnerId,
        ],
      );
      res.json({ ok: true });
    }),
  );

  router.patch(
    '/security-deposits/:id',
    asyncHandler(async (req, res) => {
      const b = req.body ?? {};
      if (
        !isValidOptionalDateStr(String(b.commencementDate ?? '')) ||
        !isValidOptionalDateStr(String(b.completionDate ?? '')) ||
        !isValidOptionalDateStr(String(b.cbDate ?? ''))
      ) {
        res.status(400).json({ error: 'Dates must use YYYY-MM-DD format.' });
        return;
      }
      const totalBillValue = toNonNegNumber(b.totalBillValue);
      const securityAmount = calculateSecurityAmount(totalBillValue);
      const hasOps = Object.prototype.hasOwnProperty.call(b, 'operatorIds') || Object.prototype.hasOwnProperty.call(b, 'operatorNames');
      await pool.query(
        `UPDATE security_deposits SET
           work_order_id = ?, work_order_no = ?, po_id = ?, po_number = ?, circle_name = ?, sub_division_name = ?,
           commencement_date = ?, completion_date = ?, cb_no = ?, cb_date = ?, mb_page_no = ?,
           total_bill_value = ?, security_amount = ?, status = ?, remarks = ?,
           operator_ids = COALESCE(?, operator_ids), operator_names = COALESCE(?, operator_names)
         WHERE id = ? AND owner_id = ?`,
        [
          String(b.workOrderId ?? ''),
          clampString(String(b.workOrderNo ?? ''), BLUEPRINT_LIMITS.SecurityDeposit.workOrderNo.maxLength),
          String(b.poId ?? ''),
          clampString(String(b.poNumber ?? ''), BLUEPRINT_LIMITS.SecurityDeposit.poNumber.maxLength),
          coerceCircleName(b.circleName),
          clampString(String(b.subDivisionName ?? ''), BLUEPRINT_LIMITS.SecurityDeposit.subDivisionName.maxLength),
          String(b.commencementDate ?? ''),
          String(b.completionDate ?? ''),
          clampString(String(b.cbNo ?? ''), BLUEPRINT_LIMITS.SecurityDeposit.cbNo.maxLength),
          String(b.cbDate ?? ''),
          clampString(String(b.mbPageNo ?? ''), BLUEPRINT_LIMITS.SecurityDeposit.mbPageNo.maxLength),
          totalBillValue,
          securityAmount,
          String(b.status ?? 'Held'),
          clampString(String(b.remarks ?? ''), BLUEPRINT_LIMITS.SecurityDeposit.remarks.maxLength),
          hasOps ? JSON.stringify(normalizeOperatorIds(b.operatorIds)) : null,
          hasOps ? JSON.stringify(normalizeOperatorNames(b.operatorNames)) : null,
          req.params.id,
          req.authUser!.workspaceOwnerId,
        ],
      );
      res.json({ ok: true });
    }),
  );

  router.post(
    '/security-deposits/:id/send-reminder',
    asyncHandler(async (req, res) => {
      if (!isSmtpConfigured()) {
        res.status(400).json({
          error:
            'SMTP email is not configured on this VPS. Set SMTP_USER and SMTP_PASS in .env to send SD Money reminder emails.',
        });
        return;
      }
      const uid = req.authUser!.workspaceOwnerId;
      const [sdRows] = await pool.query<RowDataPacket[]>(
        `SELECT sd.*, w.client_name AS wo_client_name, ws.currency_code
         FROM security_deposits sd
         LEFT JOIN work_orders w ON w.id = sd.work_order_id AND w.owner_id = sd.owner_id
         LEFT JOIN workspaces ws ON ws.owner_id = sd.owner_id
         WHERE sd.id = ? AND sd.owner_id = ?
         LIMIT 1`,
        [req.params.id, uid],
      );
      if (sdRows.length === 0) {
        res.status(404).json({ error: 'SD Money record not found.' });
        return;
      }
      const row = sdRows[0];
      const [invRows] = await pool.query<RowDataPacket[]>(
        'SELECT * FROM invoices WHERE owner_id = ?',
        [uid],
      );
      const reminder = computeSdWithdrawalReminder(
        {
          workOrderId: String(row.work_order_id ?? ''),
          workOrderNo: String(row.work_order_no ?? ''),
          poNumber: String(row.po_number ?? ''),
          circleName: coerceCircleName(row.circle_name),
          completionDate: String(row.completion_date ?? ''),
          status: String(row.status ?? 'Held') as SecurityDepositStatus,
        },
        invRows.map(mapInvoiceForReminder),
        todayIsoDate(),
      );
      if (!reminder.dueDate) {
        res.status(400).json({
          error:
            'Circle Name (GEC-I / GEC-II) and Date of Completion are required before sending a reminder email.',
        });
        return;
      }
      const recipient = resolveSdReminderRecipient(req.authUser!.email);
      const currency = (String(row.currency_code || 'INR') as CurrencyCode);
      await sendSdWithdrawalReminderEmail({
        toEmail: recipient,
        clientName: String(row.wo_client_name || row.work_order_no || ''),
        poNumber: String(row.po_number ?? ''),
        circleName: reminder.circleName,
        retentionLabel: reminder.retentionLabel,
        subDivisionName: String(row.sub_division_name ?? ''),
        completionDateFormatted: formatDisplayDate(reminder.completionDate),
        dueDateFormatted: formatDisplayDate(reminder.dueDate),
        totalBillValueFormatted: formatCurrency(Number(row.total_bill_value ?? 0), currency),
        securityAmountFormatted: formatCurrency(Number(row.security_amount ?? 0), currency),
        daysRemaining: reminder.daysRemaining,
      });
      await pool.query(
        'INSERT IGNORE INTO sd_reminder_emails (sd_id, due_date, recipient_email) VALUES (?, ?, ?)',
        [String(row.id), reminder.dueDate, recipient],
      );
      res.json({ ok: true, recipient, dueDate: reminder.dueDate });
    }),
  );

  router.delete(
    '/security-deposits/:id',
    asyncHandler(async (req, res) => {
      await pool.query('DELETE FROM security_deposits WHERE id = ? AND owner_id = ?', [
        req.params.id,
        req.authUser!.workspaceOwnerId,
      ]);
      res.json({ ok: true });
    }),
  );

  // ---------------------------------------------------------------------------
  // Inventory Items
  // ---------------------------------------------------------------------------
  router.post(
    '/inventory-items',
    asyncHandler(async (req, res) => {
      const uid = req.authUser!.workspaceOwnerId;
      const b = req.body ?? {};
      const id = makeId('inv');
      await pool.query(
        `INSERT INTO inventory_items
         (id, owner_id, sku, name, category, unit, quantity, min_threshold, unit_cost, work_order_no, last_updated_date, operator_ids, operator_names)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          uid,
          clampString(String(b.sku ?? ''), BLUEPRINT_LIMITS.InventoryItem.sku.maxLength),
          clampString(String(b.name ?? ''), BLUEPRINT_LIMITS.InventoryItem.name.maxLength),
          clampString(String(b.category ?? ''), BLUEPRINT_LIMITS.InventoryItem.category.maxLength),
          clampString(String(b.unit ?? ''), BLUEPRINT_LIMITS.InventoryItem.unit.maxLength),
          toNonNegNumber(b.quantity),
          toNonNegNumber(b.minThreshold),
          toNonNegNumber(b.unitCost),
          clampString(String(b.workOrderNo ?? ''), BLUEPRINT_LIMITS.InventoryItem.workOrderNo.maxLength),
          String(b.lastUpdatedDate ?? todayIsoDate()),
          JSON.stringify(normalizeOperatorIds(b.operatorIds)),
          JSON.stringify(normalizeOperatorNames(b.operatorNames)),
        ],
      );
      res.status(201).json({ id });
    }),
  );

  router.patch(
    '/inventory-items/:id',
    asyncHandler(async (req, res) => {
      const b = req.body ?? {};
      const hasOps = Object.prototype.hasOwnProperty.call(b, 'operatorIds') || Object.prototype.hasOwnProperty.call(b, 'operatorNames');
      await pool.query(
        `UPDATE inventory_items SET
           sku = ?, name = ?, category = ?, unit = ?, quantity = ?, min_threshold = ?, unit_cost = ?, work_order_no = ?, last_updated_date = ?,
           operator_ids = COALESCE(?, operator_ids), operator_names = COALESCE(?, operator_names)
         WHERE id = ? AND owner_id = ?`,
        [
          clampString(String(b.sku ?? ''), BLUEPRINT_LIMITS.InventoryItem.sku.maxLength),
          clampString(String(b.name ?? ''), BLUEPRINT_LIMITS.InventoryItem.name.maxLength),
          clampString(String(b.category ?? ''), BLUEPRINT_LIMITS.InventoryItem.category.maxLength),
          clampString(String(b.unit ?? ''), BLUEPRINT_LIMITS.InventoryItem.unit.maxLength),
          toNonNegNumber(b.quantity),
          toNonNegNumber(b.minThreshold),
          toNonNegNumber(b.unitCost),
          clampString(String(b.workOrderNo ?? ''), BLUEPRINT_LIMITS.InventoryItem.workOrderNo.maxLength),
          String(b.lastUpdatedDate ?? todayIsoDate()),
          hasOps ? JSON.stringify(normalizeOperatorIds(b.operatorIds)) : null,
          hasOps ? JSON.stringify(normalizeOperatorNames(b.operatorNames)) : null,
          req.params.id,
          req.authUser!.workspaceOwnerId,
        ],
      );
      res.json({ ok: true });
    }),
  );

  router.patch(
    '/inventory-items/:id/quantity',
    asyncHandler(async (req, res) => {
      await pool.query(
        'UPDATE inventory_items SET quantity = ?, last_updated_date = ? WHERE id = ? AND owner_id = ?',
        [
          toNonNegNumber(req.body?.quantity),
          todayIsoDate(),
          req.params.id,
          req.authUser!.workspaceOwnerId,
        ],
      );
      res.json({ ok: true });
    }),
  );

  router.delete(
    '/inventory-items/:id',
    asyncHandler(async (req, res) => {
      await pool.query('DELETE FROM inventory_items WHERE id = ? AND owner_id = ?', [
        req.params.id,
        req.authUser!.workspaceOwnerId,
      ]);
      res.json({ ok: true });
    }),
  );

  // ---------------------------------------------------------------------------
  // Labour Payments
  // ---------------------------------------------------------------------------
  router.post(
    '/labour-payments',
    asyncHandler(async (req, res) => {
      const uid = req.authUser!.workspaceOwnerId;
      const b = req.body ?? {};
      if (!isValidDateStr(String(b.paymentDate ?? ''))) {
        res.status(400).json({ error: 'Payment Date must be a valid YYYY-MM-DD date.' });
        return;
      }
      const totalAmount = toNonNegNumber(b.totalAmount);
      const initialPaid = Math.min(totalAmount, toNonNegNumber(b.initialPaid));
      const maxBalancePayable = Math.max(0, Math.round((totalAmount - initialPaid) * 100) / 100);
      const {
        balancePayments,
        balancePaidAmount,
        balancePaymentDate,
        balanceVoucherNo,
      } = sanitizeBalancePayments(
        Array.isArray(b.balancePayments) ? (b.balancePayments as BalancePaymentEntry[]) : [],
        maxBalancePayable,
      );
      const netPaid = Math.round((initialPaid + balancePaidAmount) * 100) / 100;
      const balanceAmount = Math.max(0, Math.round((totalAmount - netPaid) * 100) / 100);
      const id = makeId('lab');

      const bankAccountId = clampString(String(b.bankAccountId ?? ''), 128);
      const bankAccountName = bankAccountId
        ? clampString(String(b.bankAccountName ?? ''), 160)
        : '';

      await pool.query(
        `INSERT INTO labour_payments
         (id, owner_id, work_order_id, work_order_no, worker_name, trade, payment_date, days_worked, daily_rate, deductions, total_amount, initial_paid, balance_paid_amount, balance_payment_date, balance_voucher_no, balance_payments, net_paid, balance_amount, payment_mode, bank_account_id, bank_account_name, voucher_no, operator_ids, operator_names)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          uid,
          String(b.workOrderId ?? ''),
          clampString(String(b.workOrderNo ?? ''), BLUEPRINT_LIMITS.LabourPayment.workOrderNo.maxLength),
          clampString(String(b.workerName ?? ''), BLUEPRINT_LIMITS.LabourPayment.workerName.maxLength),
          clampString(String(b.trade ?? ''), BLUEPRINT_LIMITS.LabourPayment.trade.maxLength),
          String(b.paymentDate),
          toNonNegNumber(b.daysWorked),
          toNonNegNumber(b.dailyRate),
          toNonNegNumber(b.deductions),
          totalAmount,
          initialPaid,
          balancePaidAmount,
          balancePaymentDate,
          balanceVoucherNo,
          JSON.stringify(balancePayments),
          netPaid,
          balanceAmount,
          coercePaymentMode(b.paymentMode),
          bankAccountId,
          bankAccountName,
          clampString(String(b.voucherNo ?? ''), BLUEPRINT_LIMITS.LabourPayment.voucherNo.maxLength),
          JSON.stringify(normalizeOperatorIds(b.operatorIds)),
          JSON.stringify(normalizeOperatorNames(b.operatorNames)),
        ],
      );
      res.status(201).json({ id });
    }),
  );

  router.patch(
    '/labour-payments/:id',
    asyncHandler(async (req, res) => {
      const b = req.body ?? {};
      if (!isValidDateStr(String(b.paymentDate ?? ''))) {
        res.status(400).json({ error: 'Payment Date must be a valid YYYY-MM-DD date.' });
        return;
      }
      const totalAmount = toNonNegNumber(b.totalAmount);
      const initialPaid = Math.min(totalAmount, toNonNegNumber(b.initialPaid));
      const maxBalancePayable = Math.max(0, Math.round((totalAmount - initialPaid) * 100) / 100);
      const {
        balancePayments,
        balancePaidAmount,
        balancePaymentDate,
        balanceVoucherNo,
      } = sanitizeBalancePayments(
        Array.isArray(b.balancePayments) ? (b.balancePayments as BalancePaymentEntry[]) : [],
        maxBalancePayable,
      );
      const netPaid = Math.round((initialPaid + balancePaidAmount) * 100) / 100;
      const balanceAmount = Math.max(0, Math.round((totalAmount - netPaid) * 100) / 100);
      const bankAccountId = clampString(String(b.bankAccountId ?? ''), 128);
      const bankAccountName = bankAccountId
        ? clampString(String(b.bankAccountName ?? ''), 160)
        : '';

      const hasOps = Object.prototype.hasOwnProperty.call(b, 'operatorIds') || Object.prototype.hasOwnProperty.call(b, 'operatorNames');
      await pool.query(
        `UPDATE labour_payments SET
           worker_name = ?, trade = ?, payment_date = ?, days_worked = ?, daily_rate = ?, deductions = ?,
           total_amount = ?, initial_paid = ?, balance_paid_amount = ?, balance_payment_date = ?,
           balance_voucher_no = ?, balance_payments = ?, net_paid = ?, balance_amount = ?,
           payment_mode = ?, bank_account_id = ?, bank_account_name = ?, voucher_no = ?,
           operator_ids = COALESCE(?, operator_ids), operator_names = COALESCE(?, operator_names)
         WHERE id = ? AND owner_id = ?`,
        [
          clampString(String(b.workerName ?? ''), BLUEPRINT_LIMITS.LabourPayment.workerName.maxLength),
          clampString(String(b.trade ?? ''), BLUEPRINT_LIMITS.LabourPayment.trade.maxLength),
          String(b.paymentDate),
          toNonNegNumber(b.daysWorked),
          toNonNegNumber(b.dailyRate),
          toNonNegNumber(b.deductions),
          totalAmount,
          initialPaid,
          balancePaidAmount,
          balancePaymentDate,
          balanceVoucherNo,
          JSON.stringify(balancePayments),
          netPaid,
          balanceAmount,
          coercePaymentMode(b.paymentMode),
          bankAccountId,
          bankAccountName,
          clampString(String(b.voucherNo ?? ''), BLUEPRINT_LIMITS.LabourPayment.voucherNo.maxLength),
          hasOps ? JSON.stringify(normalizeOperatorIds(b.operatorIds)) : null,
          hasOps ? JSON.stringify(normalizeOperatorNames(b.operatorNames)) : null,
          req.params.id,
          req.authUser!.workspaceOwnerId,
        ],
      );
      res.json({ ok: true });
    }),
  );

  router.delete(
    '/labour-payments/:id',
    asyncHandler(async (req, res) => {
      await pool.query('DELETE FROM labour_payments WHERE id = ? AND owner_id = ?', [
        req.params.id,
        req.authUser!.workspaceOwnerId,
      ]);
      res.json({ ok: true });
    }),
  );

  // ---------------------------------------------------------------------------
  // Vendors & Vendor Transactions
  // ---------------------------------------------------------------------------
  router.post(
    '/vendors',
    asyncHandler(async (req, res) => {
      const uid = req.authUser!.workspaceOwnerId;
      const b = req.body ?? {};
      const id = makeId('ven');
      await pool.query(
        `INSERT INTO vendors
         (id, owner_id, vendor_name, contact_person, phone, category, gst_or_tax_id, opening_balance, operator_ids, operator_names)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          uid,
          clampString(String(b.vendorName ?? ''), BLUEPRINT_LIMITS.Vendor.vendorName.maxLength),
          clampString(String(b.contactPerson ?? ''), BLUEPRINT_LIMITS.Vendor.contactPerson.maxLength),
          clampString(String(b.phone ?? ''), BLUEPRINT_LIMITS.Vendor.phone.maxLength),
          clampString(String(b.category ?? ''), BLUEPRINT_LIMITS.Vendor.category.maxLength),
          clampString(String(b.gstOrTaxId ?? ''), BLUEPRINT_LIMITS.Vendor.gstOrTaxId.maxLength),
          toNonNegNumber(b.openingBalance),
          JSON.stringify(normalizeOperatorIds(b.operatorIds)),
          JSON.stringify(normalizeOperatorNames(b.operatorNames)),
        ],
      );
      res.status(201).json({ id });
    }),
  );

  router.patch(
    '/vendors/:id',
    asyncHandler(async (req, res) => {
      const b = req.body ?? {};
      const hasOps = Object.prototype.hasOwnProperty.call(b, 'operatorIds') || Object.prototype.hasOwnProperty.call(b, 'operatorNames');
      await pool.query(
        `UPDATE vendors SET
           vendor_name = ?, contact_person = ?, phone = ?, category = ?, gst_or_tax_id = ?, opening_balance = ?,
           operator_ids = COALESCE(?, operator_ids), operator_names = COALESCE(?, operator_names)
         WHERE id = ? AND owner_id = ?`,
        [
          clampString(String(b.vendorName ?? ''), BLUEPRINT_LIMITS.Vendor.vendorName.maxLength),
          clampString(String(b.contactPerson ?? ''), BLUEPRINT_LIMITS.Vendor.contactPerson.maxLength),
          clampString(String(b.phone ?? ''), BLUEPRINT_LIMITS.Vendor.phone.maxLength),
          clampString(String(b.category ?? ''), BLUEPRINT_LIMITS.Vendor.category.maxLength),
          clampString(String(b.gstOrTaxId ?? ''), BLUEPRINT_LIMITS.Vendor.gstOrTaxId.maxLength),
          toNonNegNumber(b.openingBalance),
          hasOps ? JSON.stringify(normalizeOperatorIds(b.operatorIds)) : null,
          hasOps ? JSON.stringify(normalizeOperatorNames(b.operatorNames)) : null,
          req.params.id,
          req.authUser!.workspaceOwnerId,
        ],
      );
      res.json({ ok: true });
    }),
  );

  router.delete(
    '/vendors/:id',
    asyncHandler(async (req, res) => {
      await pool.query('DELETE FROM vendors WHERE id = ? AND owner_id = ?', [
        req.params.id,
        req.authUser!.workspaceOwnerId,
      ]);
      res.json({ ok: true });
    }),
  );

  router.post(
    '/vendor-transactions',
    asyncHandler(async (req, res) => {
      const uid = req.authUser!.workspaceOwnerId;
      const b = req.body ?? {};
      const isPurchase = b.txType === 'Purchase';
      const purchaseGst = isPurchase
        ? Number(b.amount) > 0
          ? computeVendorPurchaseFromTotal(Number(b.amount))
          : computeVendorPurchaseGst(Number(b.baseAmount))
        : null;
      const amount = Math.max(
        0.01,
        toNonNegNumber(isPurchase ? purchaseGst!.totalAmount : b.amount),
      );
      const baseAmount = isPurchase ? purchaseGst!.baseAmount : 0;
      const gstAmount = isPurchase ? purchaseGst!.gstAmount : 0;
      const bankAccountId = isPurchase ? '' : clampString(String(b.bankAccountId ?? ''), 128);
      const bankAccountName = bankAccountId
        ? clampString(String(b.bankAccountName ?? ''), 160)
        : '';
      const projectExpenseId = clampString(
        String(b.projectExpenseId ?? ''),
        BLUEPRINT_LIMITS.VendorTransaction.projectExpenseId.maxLength,
      );
      const id = makeId('vtx');
      await pool.query(
        `INSERT INTO vendor_transactions
         (id, owner_id, vendor_id, vendor_name, work_order_no, tx_type, tx_date, amount, base_amount, gst_amount, reference_no, payment_mode, bank_account_id, bank_account_name, project_expense_id, description, operator_ids, operator_names)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          uid,
          String(b.vendorId ?? ''),
          clampString(String(b.vendorName ?? ''), BLUEPRINT_LIMITS.VendorTransaction.vendorName.maxLength),
          clampString(String(b.workOrderNo ?? ''), BLUEPRINT_LIMITS.VendorTransaction.workOrderNo.maxLength),
          isPurchase ? 'Purchase' : 'Payment',
          String(b.txDate ?? todayIsoDate()),
          amount,
          baseAmount,
          gstAmount,
          clampString(String(b.referenceNo ?? ''), BLUEPRINT_LIMITS.VendorTransaction.referenceNo.maxLength),
          clampString(String(b.paymentMode ?? 'Credit'), BLUEPRINT_LIMITS.VendorTransaction.paymentMode.maxLength),
          bankAccountId,
          bankAccountName,
          projectExpenseId,
          clampString(String(b.description ?? ''), BLUEPRINT_LIMITS.VendorTransaction.description.maxLength),
          JSON.stringify(normalizeOperatorIds(b.operatorIds)),
          JSON.stringify(normalizeOperatorNames(b.operatorNames)),
        ],
      );
      res.status(201).json({ id });
    }),
  );

  router.patch(
    '/vendor-transactions/:id',
    asyncHandler(async (req, res) => {
      const b = req.body ?? {};
      const isPurchase = b.txType === 'Purchase';
      const purchaseGst = isPurchase
        ? Number(b.amount) > 0
          ? computeVendorPurchaseFromTotal(Number(b.amount))
          : computeVendorPurchaseGst(Number(b.baseAmount))
        : null;
      const amount = Math.max(
        0.01,
        toNonNegNumber(isPurchase ? purchaseGst!.totalAmount : b.amount),
      );
      const baseAmount = isPurchase ? purchaseGst!.baseAmount : 0;
      const gstAmount = isPurchase ? purchaseGst!.gstAmount : 0;
      const bankAccountId = isPurchase ? '' : clampString(String(b.bankAccountId ?? ''), 128);
      const bankAccountName = bankAccountId
        ? clampString(String(b.bankAccountName ?? ''), 160)
        : '';
      const hasProjectExpenseId = Object.prototype.hasOwnProperty.call(b, 'projectExpenseId');
      const projectExpenseId = hasProjectExpenseId
        ? clampString(
            String(b.projectExpenseId ?? ''),
            BLUEPRINT_LIMITS.VendorTransaction.projectExpenseId.maxLength,
          )
        : null;

      const hasOps = Object.prototype.hasOwnProperty.call(b, 'operatorIds') || Object.prototype.hasOwnProperty.call(b, 'operatorNames');
      await pool.query(
        `UPDATE vendor_transactions SET
           work_order_no = ?, tx_type = ?, tx_date = ?, amount = ?, base_amount = ?, gst_amount = ?,
           reference_no = ?, payment_mode = ?, bank_account_id = ?, bank_account_name = ?,
           project_expense_id = COALESCE(?, project_expense_id), description = ?,
           operator_ids = COALESCE(?, operator_ids), operator_names = COALESCE(?, operator_names)
         WHERE id = ? AND owner_id = ?`,
        [
          clampString(String(b.workOrderNo ?? ''), BLUEPRINT_LIMITS.VendorTransaction.workOrderNo.maxLength),
          isPurchase ? 'Purchase' : 'Payment',
          String(b.txDate ?? todayIsoDate()),
          amount,
          baseAmount,
          gstAmount,
          clampString(String(b.referenceNo ?? ''), BLUEPRINT_LIMITS.VendorTransaction.referenceNo.maxLength),
          clampString(String(b.paymentMode ?? 'Credit'), BLUEPRINT_LIMITS.VendorTransaction.paymentMode.maxLength),
          bankAccountId,
          bankAccountName,
          projectExpenseId,
          clampString(String(b.description ?? ''), BLUEPRINT_LIMITS.VendorTransaction.description.maxLength),
          hasOps ? JSON.stringify(normalizeOperatorIds(b.operatorIds)) : null,
          hasOps ? JSON.stringify(normalizeOperatorNames(b.operatorNames)) : null,
          req.params.id,
          req.authUser!.workspaceOwnerId,
        ],
      );
      res.json({ ok: true });
    }),
  );

  router.delete(
    '/vendor-transactions/:id',
    asyncHandler(async (req, res) => {
      await pool.query('DELETE FROM vendor_transactions WHERE id = ? AND owner_id = ?', [
        req.params.id,
        req.authUser!.workspaceOwnerId,
      ]);
      res.json({ ok: true });
    }),
  );

  // ---------------------------------------------------------------------------
  // Project Expenses
  // ---------------------------------------------------------------------------
  router.post(
    '/project-expenses',
    asyncHandler(async (req, res) => {
      const uid = req.authUser!.workspaceOwnerId;
      const b = req.body ?? {};
      if (!isValidDateStr(String(b.expenseDate ?? ''))) {
        res.status(400).json({ error: 'Expense Date must use YYYY-MM-DD format.' });
        return;
      }
      if (b.status !== 'Paid' && b.status !== 'Unpaid') {
        res.status(400).json({ error: 'Expense status must be Paid or Unpaid.' });
        return;
      }
      const mode = coerceProjectExpensePaymentMode(b.paymentMode);
      const bankAccountId = mode === 'None' ? '' : clampString(String(b.bankAccountId ?? ''), 128);
      const bankAccountName = bankAccountId
        ? clampString(String(b.bankAccountName ?? ''), 160)
        : '';
      const loanId = clampString(String(b.loanId ?? ''), BLUEPRINT_LIMITS.ProjectExpense.loanId.maxLength);
      const borrowerName = loanId
        ? clampString(String(b.borrowerName ?? ''), BLUEPRINT_LIMITS.ProjectExpense.borrowerName.maxLength)
        : '';
      const vendorAllocations = sanitizeProjectExpenseVendorAllocations(b.vendorAllocations);
      const id = makeId('exp');
      await pool.query(
        `INSERT INTO project_expenses
         (id, owner_id, work_order_id, work_order_no, expense_date, category, title, paid_to, amount, payment_mode, bank_account_id, bank_account_name, loan_id, borrower_name, vendor_allocations, status, voucher_no, remarks, operator_ids, operator_names)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          uid,
          String(b.workOrderId ?? ''),
          clampString(String(b.workOrderNo ?? ''), BLUEPRINT_LIMITS.ProjectExpense.workOrderNo.maxLength),
          String(b.expenseDate),
          clampString(String(b.category ?? ''), BLUEPRINT_LIMITS.ProjectExpense.category.maxLength),
          clampString(String(b.title ?? ''), BLUEPRINT_LIMITS.ProjectExpense.title.maxLength),
          clampString(String(b.paidTo ?? ''), BLUEPRINT_LIMITS.ProjectExpense.paidTo.maxLength),
          Math.max(0.01, toNonNegNumber(b.amount)),
          mode,
          bankAccountId,
          bankAccountName,
          loanId,
          borrowerName,
          JSON.stringify(vendorAllocations),
          b.status,
          clampString(String(b.voucherNo ?? ''), BLUEPRINT_LIMITS.ProjectExpense.voucherNo.maxLength),
          clampString(String(b.remarks ?? ''), BLUEPRINT_LIMITS.ProjectExpense.remarks.maxLength),
          JSON.stringify(normalizeOperatorIds(b.operatorIds)),
          JSON.stringify(normalizeOperatorNames(b.operatorNames)),
        ],
      );
      res.status(201).json({ id });
    }),
  );

  router.patch(
    '/project-expenses/:id',
    asyncHandler(async (req, res) => {
      const b = req.body ?? {};
      if (!isValidDateStr(String(b.expenseDate ?? ''))) {
        res.status(400).json({ error: 'Expense Date must use YYYY-MM-DD format.' });
        return;
      }
      if (b.status !== 'Paid' && b.status !== 'Unpaid') {
        res.status(400).json({ error: 'Expense status must be Paid or Unpaid.' });
        return;
      }
      const mode = coerceProjectExpensePaymentMode(b.paymentMode);
      const bankAccountId = mode === 'None' ? '' : clampString(String(b.bankAccountId ?? ''), 128);
      const bankAccountName = bankAccountId
        ? clampString(String(b.bankAccountName ?? ''), 160)
        : '';
      const loanId = clampString(String(b.loanId ?? ''), BLUEPRINT_LIMITS.ProjectExpense.loanId.maxLength);
      const borrowerName = loanId
        ? clampString(String(b.borrowerName ?? ''), BLUEPRINT_LIMITS.ProjectExpense.borrowerName.maxLength)
        : '';
      const vendorAllocations = sanitizeProjectExpenseVendorAllocations(b.vendorAllocations);
      const hasOps = Object.prototype.hasOwnProperty.call(b, 'operatorIds') || Object.prototype.hasOwnProperty.call(b, 'operatorNames');
      await pool.query(
        `UPDATE project_expenses SET
           work_order_id = ?, work_order_no = ?, expense_date = ?, category = ?, title = ?, paid_to = ?,
           amount = ?, payment_mode = ?, bank_account_id = ?, bank_account_name = ?, loan_id = ?, borrower_name = ?, vendor_allocations = ?, status = ?, voucher_no = ?, remarks = ?,
           operator_ids = COALESCE(?, operator_ids), operator_names = COALESCE(?, operator_names)
         WHERE id = ? AND owner_id = ?`,
        [
          String(b.workOrderId ?? ''),
          clampString(String(b.workOrderNo ?? ''), BLUEPRINT_LIMITS.ProjectExpense.workOrderNo.maxLength),
          String(b.expenseDate),
          clampString(String(b.category ?? ''), BLUEPRINT_LIMITS.ProjectExpense.category.maxLength),
          clampString(String(b.title ?? ''), BLUEPRINT_LIMITS.ProjectExpense.title.maxLength),
          clampString(String(b.paidTo ?? ''), BLUEPRINT_LIMITS.ProjectExpense.paidTo.maxLength),
          Math.max(0.01, toNonNegNumber(b.amount)),
          mode,
          bankAccountId,
          bankAccountName,
          loanId,
          borrowerName,
          JSON.stringify(vendorAllocations),
          b.status,
          clampString(String(b.voucherNo ?? ''), BLUEPRINT_LIMITS.ProjectExpense.voucherNo.maxLength),
          clampString(String(b.remarks ?? ''), BLUEPRINT_LIMITS.ProjectExpense.remarks.maxLength),
          hasOps ? JSON.stringify(normalizeOperatorIds(b.operatorIds)) : null,
          hasOps ? JSON.stringify(normalizeOperatorNames(b.operatorNames)) : null,
          req.params.id,
          req.authUser!.workspaceOwnerId,
        ],
      );
      res.json({ ok: true });
    }),
  );

  router.delete(
    '/project-expenses/:id',
    asyncHandler(async (req, res) => {
      await pool.query('DELETE FROM project_expenses WHERE id = ? AND owner_id = ?', [
        req.params.id,
        req.authUser!.workspaceOwnerId,
      ]);
      res.json({ ok: true });
    }),
  );

  // ---------------------------------------------------------------------------
  // Petty Cash
  // ---------------------------------------------------------------------------
  router.post(
    '/petty-cash',
    asyncHandler(async (req, res) => {
      await ensurePettyCashTable(pool);
      const uid = req.authUser!.workspaceOwnerId;
      const b = req.body ?? {};
      if (!isValidDateStr(String(b.entryDate ?? ''))) {
        res.status(400).json({ error: 'Entry Date must use YYYY-MM-DD format.' });
        return;
      }
      if (b.entryType !== 'Cash In' && b.entryType !== 'Cash Out') {
        res.status(400).json({ error: 'Entry type must be Cash In or Cash Out.' });
        return;
      }
      const bankAccountId = clampString(String(b.bankAccountId ?? ''), 128);
      const rawBankName = String(b.bankAccountName ?? '').trim();
      const bankAccountName = bankAccountId
        ? clampString(rawBankName, 160)
        : rawBankName === 'Cash' || rawBankName === 'None'
          ? rawBankName
          : '';
      const loanId = clampString(
        String(b.loanId ?? ''),
        BLUEPRINT_LIMITS.PettyCashEntry.loanId.maxLength,
      );
      const borrowerName = loanId
        ? clampString(
            String(b.borrowerName ?? ''),
            BLUEPRINT_LIMITS.PettyCashEntry.borrowerName.maxLength,
          )
        : '';
      const operatorId = clampString(
        String(b.operatorId ?? ''),
        BLUEPRINT_LIMITS.PettyCashEntry.operatorId.maxLength,
      );
      const operatorName = clampString(
        String(b.operatorName ?? ''),
        BLUEPRINT_LIMITS.PettyCashEntry.operatorName.maxLength,
      );
      const operatorIds = normalizeOperatorIds(b.operatorIds);
      const operatorNames = normalizeOperatorNames(b.operatorNames);
      const id = makeId('pc');
      await pool.query(
        `INSERT INTO petty_cash_entries
         (id, owner_id, entry_date, entry_type, category, title, party_name, amount, voucher_no, bank_account_id, bank_account_name, loan_id, borrower_name, operator_id, operator_name, operator_ids, operator_names, remarks)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          uid,
          String(b.entryDate),
          b.entryType,
          clampString(String(b.category ?? ''), BLUEPRINT_LIMITS.PettyCashEntry.category.maxLength),
          clampString(String(b.title ?? ''), BLUEPRINT_LIMITS.PettyCashEntry.title.maxLength),
          clampString(String(b.partyName ?? ''), BLUEPRINT_LIMITS.PettyCashEntry.partyName.maxLength),
          Math.max(0.01, toNonNegNumber(b.amount)),
          clampString(String(b.voucherNo ?? ''), BLUEPRINT_LIMITS.PettyCashEntry.voucherNo.maxLength),
          bankAccountId,
          bankAccountName,
          loanId,
          borrowerName,
          operatorId,
          operatorName,
          JSON.stringify(operatorIds),
          JSON.stringify(operatorNames),
          clampString(String(b.remarks ?? ''), BLUEPRINT_LIMITS.PettyCashEntry.remarks.maxLength),
        ],
      );
      res.status(201).json({ id });
    }),
  );

  router.patch(
    '/petty-cash/:id',
    asyncHandler(async (req, res) => {
      await ensurePettyCashTable(pool);
      const b = req.body ?? {};
      if (!isValidDateStr(String(b.entryDate ?? ''))) {
        res.status(400).json({ error: 'Entry Date must use YYYY-MM-DD format.' });
        return;
      }
      if (b.entryType !== 'Cash In' && b.entryType !== 'Cash Out') {
        res.status(400).json({ error: 'Entry type must be Cash In or Cash Out.' });
        return;
      }
      const bankAccountId = clampString(String(b.bankAccountId ?? ''), 128);
      const rawBankName = String(b.bankAccountName ?? '').trim();
      const bankAccountName = bankAccountId
        ? clampString(rawBankName, 160)
        : rawBankName === 'Cash' || rawBankName === 'None'
          ? rawBankName
          : '';
      const loanId = clampString(
        String(b.loanId ?? ''),
        BLUEPRINT_LIMITS.PettyCashEntry.loanId.maxLength,
      );
      const borrowerName = loanId
        ? clampString(
            String(b.borrowerName ?? ''),
            BLUEPRINT_LIMITS.PettyCashEntry.borrowerName.maxLength,
          )
        : '';
      const operatorId = clampString(
        String(b.operatorId ?? ''),
        BLUEPRINT_LIMITS.PettyCashEntry.operatorId.maxLength,
      );
      const operatorName = clampString(
        String(b.operatorName ?? ''),
        BLUEPRINT_LIMITS.PettyCashEntry.operatorName.maxLength,
      );
      const hasOpIds = b.operatorIds !== undefined;
      const hasOpNames = b.operatorNames !== undefined;
      const operatorIdsJson = hasOpIds ? JSON.stringify(normalizeOperatorIds(b.operatorIds)) : null;
      const operatorNamesJson = hasOpNames ? JSON.stringify(normalizeOperatorNames(b.operatorNames)) : null;
      await pool.query(
        `UPDATE petty_cash_entries SET
           entry_date = ?, entry_type = ?, category = ?, title = ?, party_name = ?,
           amount = ?, voucher_no = ?, bank_account_id = ?, bank_account_name = ?, loan_id = ?, borrower_name = ?, operator_id = ?, operator_name = ?,
           operator_ids = COALESCE(?, operator_ids), operator_names = COALESCE(?, operator_names), remarks = ?
         WHERE id = ? AND owner_id = ?`,
        [
          String(b.entryDate),
          b.entryType,
          clampString(String(b.category ?? ''), BLUEPRINT_LIMITS.PettyCashEntry.category.maxLength),
          clampString(String(b.title ?? ''), BLUEPRINT_LIMITS.PettyCashEntry.title.maxLength),
          clampString(String(b.partyName ?? ''), BLUEPRINT_LIMITS.PettyCashEntry.partyName.maxLength),
          Math.max(0.01, toNonNegNumber(b.amount)),
          clampString(String(b.voucherNo ?? ''), BLUEPRINT_LIMITS.PettyCashEntry.voucherNo.maxLength),
          bankAccountId,
          bankAccountName,
          loanId,
          borrowerName,
          operatorId,
          operatorName,
          operatorIdsJson,
          operatorNamesJson,
          clampString(String(b.remarks ?? ''), BLUEPRINT_LIMITS.PettyCashEntry.remarks.maxLength),
          req.params.id,
          req.authUser!.workspaceOwnerId,
        ],
      );
      res.json({ ok: true });
    }),
  );

  router.delete(
    '/petty-cash/:id',
    asyncHandler(async (req, res) => {
      await ensurePettyCashTable(pool);
      await pool.query('DELETE FROM petty_cash_entries WHERE id = ? AND owner_id = ?', [
        req.params.id,
        req.authUser!.workspaceOwnerId,
      ]);
      res.json({ ok: true });
    }),
  );

  // ---------------------------------------------------------------------------
  // GST Payments
  // ---------------------------------------------------------------------------
  router.post(
    '/gst-payments',
    asyncHandler(async (req, res) => {
      const uid = req.authUser!.workspaceOwnerId;
      const b = req.body ?? {};
      if (!isValidDateStr(String(b.paymentDate ?? ''))) {
        res.status(400).json({ error: 'Payment Date must use YYYY-MM-DD format.' });
        return;
      }
      const bankAccountId = clampString(String(b.bankAccountId ?? ''), 128);
      const bankAccountName = bankAccountId
        ? clampString(String(b.bankAccountName ?? ''), 160)
        : '';
      const id = makeId('gstp');
      await pool.query(
        `INSERT INTO gst_payments
         (id, owner_id, work_order_id, work_order_no, payment_date, amount, payment_mode, bank_account_id, bank_account_name, challan_no, remarks, operator_ids, operator_names)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          uid,
          String(b.workOrderId ?? ''),
          clampString(String(b.workOrderNo ?? ''), BLUEPRINT_LIMITS.GstPayment.workOrderNo.maxLength),
          String(b.paymentDate),
          Math.max(0.01, toNonNegNumber(b.amount)),
          coercePaymentMode(b.paymentMode),
          bankAccountId,
          bankAccountName,
          clampString(String(b.challanNo ?? ''), BLUEPRINT_LIMITS.GstPayment.challanNo.maxLength),
          clampString(String(b.remarks ?? ''), BLUEPRINT_LIMITS.GstPayment.remarks.maxLength),
          JSON.stringify(normalizeOperatorIds(b.operatorIds)),
          JSON.stringify(normalizeOperatorNames(b.operatorNames)),
        ],
      );
      res.status(201).json({ id });
    }),
  );

  router.patch(
    '/gst-payments/:id',
    asyncHandler(async (req, res) => {
      const b = req.body ?? {};
      if (!isValidDateStr(String(b.paymentDate ?? ''))) {
        res.status(400).json({ error: 'Payment Date must use YYYY-MM-DD format.' });
        return;
      }
      const bankAccountId = clampString(String(b.bankAccountId ?? ''), 128);
      const bankAccountName = bankAccountId
        ? clampString(String(b.bankAccountName ?? ''), 160)
        : '';
      const hasOps = Object.prototype.hasOwnProperty.call(b, 'operatorIds') || Object.prototype.hasOwnProperty.call(b, 'operatorNames');
      await pool.query(
        `UPDATE gst_payments SET
           work_order_id = ?, work_order_no = ?, payment_date = ?, amount = ?, payment_mode = ?,
           bank_account_id = ?, bank_account_name = ?, challan_no = ?, remarks = ?,
           operator_ids = COALESCE(?, operator_ids), operator_names = COALESCE(?, operator_names)
         WHERE id = ? AND owner_id = ?`,
        [
          String(b.workOrderId ?? ''),
          clampString(String(b.workOrderNo ?? ''), BLUEPRINT_LIMITS.GstPayment.workOrderNo.maxLength),
          String(b.paymentDate),
          Math.max(0.01, toNonNegNumber(b.amount)),
          coercePaymentMode(b.paymentMode),
          bankAccountId,
          bankAccountName,
          clampString(String(b.challanNo ?? ''), BLUEPRINT_LIMITS.GstPayment.challanNo.maxLength),
          clampString(String(b.remarks ?? ''), BLUEPRINT_LIMITS.GstPayment.remarks.maxLength),
          hasOps ? JSON.stringify(normalizeOperatorIds(b.operatorIds)) : null,
          hasOps ? JSON.stringify(normalizeOperatorNames(b.operatorNames)) : null,
          req.params.id,
          req.authUser!.workspaceOwnerId,
        ],
      );
      res.json({ ok: true });
    }),
  );

  router.delete(
    '/gst-payments/:id',
    asyncHandler(async (req, res) => {
      await pool.query('DELETE FROM gst_payments WHERE id = ? AND owner_id = ?', [
        req.params.id,
        req.authUser!.workspaceOwnerId,
      ]);
      res.json({ ok: true });
    }),
  );

  // ---------------------------------------------------------------------------
  // GST TDS Receipts (1% CGST + 1% SGST received in GST Portal)
  // ---------------------------------------------------------------------------
  router.post(
    '/gst-tds-receipts',
    asyncHandler(async (req, res) => {
      await ensureGstTdsReceiptsTable(pool);
      const uid = req.authUser!.workspaceOwnerId;
      const b = req.body ?? {};
      if (!isValidDateStr(String(b.receivedDate ?? ''))) {
        res.status(400).json({ error: 'Received Date must use YYYY-MM-DD format.' });
        return;
      }
      const cgstTdsAmount = toNonNegNumber(b.cgstTdsAmount);
      const sgstTdsAmount = toNonNegNumber(b.sgstTdsAmount);
      const amount = Math.round((cgstTdsAmount + sgstTdsAmount) * 100) / 100;
      if (amount <= 0) {
        res.status(400).json({ error: '1% CGST + 1% SGST amount must be greater than zero.' });
        return;
      }
      const id = makeId('gtds');
      await pool.query(
        `INSERT INTO gst_tds_receipts
         (id, owner_id, work_order_id, work_order_no, invoice_id, invoice_no, received_date, cgst_tds_amount, sgst_tds_amount, amount, portal_reference_no, remarks, operator_ids, operator_names)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          uid,
          clampString(String(b.workOrderId ?? ''), 128),
          clampString(String(b.workOrderNo ?? ''), BLUEPRINT_LIMITS.GstTdsReceipt.workOrderNo.maxLength),
          clampString(String(b.invoiceId ?? ''), 128),
          clampString(String(b.invoiceNo ?? ''), BLUEPRINT_LIMITS.GstTdsReceipt.invoiceNo.maxLength),
          String(b.receivedDate),
          cgstTdsAmount,
          sgstTdsAmount,
          amount,
          clampString(String(b.portalReferenceNo ?? ''), BLUEPRINT_LIMITS.GstTdsReceipt.portalReferenceNo.maxLength),
          clampString(String(b.remarks ?? ''), BLUEPRINT_LIMITS.GstTdsReceipt.remarks.maxLength),
          JSON.stringify(normalizeOperatorIds(b.operatorIds)),
          JSON.stringify(normalizeOperatorNames(b.operatorNames)),
        ],
      );
      res.status(201).json({ id });
    }),
  );

  router.patch(
    '/gst-tds-receipts/:id',
    asyncHandler(async (req, res) => {
      await ensureGstTdsReceiptsTable(pool);
      const b = req.body ?? {};
      if (!isValidDateStr(String(b.receivedDate ?? ''))) {
        res.status(400).json({ error: 'Received Date must use YYYY-MM-DD format.' });
        return;
      }
      const cgstTdsAmount = toNonNegNumber(b.cgstTdsAmount);
      const sgstTdsAmount = toNonNegNumber(b.sgstTdsAmount);
      const amount = Math.round((cgstTdsAmount + sgstTdsAmount) * 100) / 100;
      if (amount <= 0) {
        res.status(400).json({ error: '1% CGST + 1% SGST amount must be greater than zero.' });
        return;
      }
      const hasOps = Object.prototype.hasOwnProperty.call(b, 'operatorIds') || Object.prototype.hasOwnProperty.call(b, 'operatorNames');
      await pool.query(
        `UPDATE gst_tds_receipts SET
           work_order_id = ?, work_order_no = ?, invoice_id = ?, invoice_no = ?, received_date = ?,
           cgst_tds_amount = ?, sgst_tds_amount = ?, amount = ?, portal_reference_no = ?, remarks = ?,
           operator_ids = COALESCE(?, operator_ids), operator_names = COALESCE(?, operator_names)
         WHERE id = ? AND owner_id = ?`,
        [
          clampString(String(b.workOrderId ?? ''), 128),
          clampString(String(b.workOrderNo ?? ''), BLUEPRINT_LIMITS.GstTdsReceipt.workOrderNo.maxLength),
          clampString(String(b.invoiceId ?? ''), 128),
          clampString(String(b.invoiceNo ?? ''), BLUEPRINT_LIMITS.GstTdsReceipt.invoiceNo.maxLength),
          String(b.receivedDate),
          cgstTdsAmount,
          sgstTdsAmount,
          amount,
          clampString(String(b.portalReferenceNo ?? ''), BLUEPRINT_LIMITS.GstTdsReceipt.portalReferenceNo.maxLength),
          clampString(String(b.remarks ?? ''), BLUEPRINT_LIMITS.GstTdsReceipt.remarks.maxLength),
          hasOps ? JSON.stringify(normalizeOperatorIds(b.operatorIds)) : null,
          hasOps ? JSON.stringify(normalizeOperatorNames(b.operatorNames)) : null,
          req.params.id,
          req.authUser!.workspaceOwnerId,
        ],
      );
      res.json({ ok: true });
    }),
  );

  router.delete(
    '/gst-tds-receipts/:id',
    asyncHandler(async (req, res) => {
      await ensureGstTdsReceiptsTable(pool);
      await pool.query('DELETE FROM gst_tds_receipts WHERE id = ? AND owner_id = ?', [
        req.params.id,
        req.authUser!.workspaceOwnerId,
      ]);
      res.json({ ok: true });
    }),
  );

  // ---------------------------------------------------------------------------
  // Income Tax Records
  // ---------------------------------------------------------------------------
  router.post(
    '/income-tax-records',
    asyncHandler(async (req, res) => {
      await ensureIncomeTaxRecordsTable(pool);
      const uid = req.authUser!.workspaceOwnerId;
      const b = req.body ?? {};
      if (!isValidDateStr(String(b.recordDate ?? ''))) {
        res.status(400).json({ error: 'Record Date must use YYYY-MM-DD format.' });
        return;
      }
      const recordType: IncomeTaxRecordType = (
        BLUEPRINT_LIMITS.IncomeTaxRecord.recordTypes as readonly string[]
      ).includes(String(b.recordType ?? ''))
        ? (b.recordType as IncomeTaxRecordType)
        : 'TDS Deducted (Invoice)';
      const challanOrCertNo = clampString(
        String(b.challanOrCertNo ?? ''),
        BLUEPRINT_LIMITS.IncomeTaxRecord.challanOrCertNo.maxLength,
      );
      if (!challanOrCertNo) {
        res.status(400).json({ error: 'Challan / Certificate Reference No is required.' });
        return;
      }
      const rawBankId =
        recordType === 'TDS Deducted (Invoice)' ? '' : String(b.bankAccountId ?? '');
      const bankAccountId = clampString(rawBankId, 128);
      const bankAccountName = bankAccountId
        ? clampString(String(b.bankAccountName ?? ''), 160)
        : '';
      const id = makeId('itr');
      await pool.query(
        `INSERT INTO income_tax_records
         (id, owner_id, work_order_id, work_order_no, record_date, record_type, financial_year, challan_or_cert_no, pan_or_tan, taxable_value, amount, payment_mode, bank_account_id, bank_account_name, remarks, operator_ids, operator_names)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          uid,
          clampString(String(b.workOrderId ?? ''), 128),
          clampString(String(b.workOrderNo ?? ''), BLUEPRINT_LIMITS.IncomeTaxRecord.workOrderNo.maxLength),
          String(b.recordDate),
          recordType,
          clampString(String(b.financialYear ?? ''), BLUEPRINT_LIMITS.IncomeTaxRecord.financialYear.maxLength),
          challanOrCertNo,
          clampString(String(b.panOrTan ?? '').toUpperCase(), BLUEPRINT_LIMITS.IncomeTaxRecord.panOrTan.maxLength),
          toNonNegNumber(b.taxableValue),
          Math.max(0.01, toNonNegNumber(b.amount)),
          coercePaymentMode(b.paymentMode),
          bankAccountId,
          bankAccountName,
          clampString(String(b.remarks ?? ''), BLUEPRINT_LIMITS.IncomeTaxRecord.remarks.maxLength),
          JSON.stringify(normalizeOperatorIds(b.operatorIds)),
          JSON.stringify(normalizeOperatorNames(b.operatorNames)),
        ],
      );
      res.status(201).json({ id });
    }),
  );

  router.patch(
    '/income-tax-records/:id',
    asyncHandler(async (req, res) => {
      await ensureIncomeTaxRecordsTable(pool);
      const b = req.body ?? {};
      if (!isValidDateStr(String(b.recordDate ?? ''))) {
        res.status(400).json({ error: 'Record Date must use YYYY-MM-DD format.' });
        return;
      }
      const recordType: IncomeTaxRecordType = (
        BLUEPRINT_LIMITS.IncomeTaxRecord.recordTypes as readonly string[]
      ).includes(String(b.recordType ?? ''))
        ? (b.recordType as IncomeTaxRecordType)
        : 'TDS Deducted (Invoice)';
      const challanOrCertNo = clampString(
        String(b.challanOrCertNo ?? ''),
        BLUEPRINT_LIMITS.IncomeTaxRecord.challanOrCertNo.maxLength,
      );
      if (!challanOrCertNo) {
        res.status(400).json({ error: 'Challan / Certificate Reference No is required.' });
        return;
      }
      const rawBankId =
        recordType === 'TDS Deducted (Invoice)' ? '' : String(b.bankAccountId ?? '');
      const bankAccountId = clampString(rawBankId, 128);
      const bankAccountName = bankAccountId
        ? clampString(String(b.bankAccountName ?? ''), 160)
        : '';
      const hasOps =
        Object.prototype.hasOwnProperty.call(b, 'operatorIds') ||
        Object.prototype.hasOwnProperty.call(b, 'operatorNames');
      await pool.query(
        `UPDATE income_tax_records SET
           work_order_id = ?, work_order_no = ?, record_date = ?, record_type = ?,
           financial_year = ?, challan_or_cert_no = ?, pan_or_tan = ?, taxable_value = ?,
           amount = ?, payment_mode = ?, bank_account_id = ?, bank_account_name = ?, remarks = ?,
           operator_ids = COALESCE(?, operator_ids), operator_names = COALESCE(?, operator_names)
         WHERE id = ? AND owner_id = ?`,
        [
          clampString(String(b.workOrderId ?? ''), 128),
          clampString(String(b.workOrderNo ?? ''), BLUEPRINT_LIMITS.IncomeTaxRecord.workOrderNo.maxLength),
          String(b.recordDate),
          recordType,
          clampString(String(b.financialYear ?? ''), BLUEPRINT_LIMITS.IncomeTaxRecord.financialYear.maxLength),
          challanOrCertNo,
          clampString(String(b.panOrTan ?? '').toUpperCase(), BLUEPRINT_LIMITS.IncomeTaxRecord.panOrTan.maxLength),
          toNonNegNumber(b.taxableValue),
          Math.max(0.01, toNonNegNumber(b.amount)),
          coercePaymentMode(b.paymentMode),
          bankAccountId,
          bankAccountName,
          clampString(String(b.remarks ?? ''), BLUEPRINT_LIMITS.IncomeTaxRecord.remarks.maxLength),
          hasOps ? JSON.stringify(normalizeOperatorIds(b.operatorIds)) : null,
          hasOps ? JSON.stringify(normalizeOperatorNames(b.operatorNames)) : null,
          req.params.id,
          req.authUser!.workspaceOwnerId,
        ],
      );
      res.json({ ok: true });
    }),
  );

  router.delete(
    '/income-tax-records/:id',
    asyncHandler(async (req, res) => {
      await ensureIncomeTaxRecordsTable(pool);
      await pool.query('DELETE FROM income_tax_records WHERE id = ? AND owner_id = ?', [
        req.params.id,
        req.authUser!.workspaceOwnerId,
      ]);
      res.json({ ok: true });
    }),
  );

  // ---------------------------------------------------------------------------
  // Labour Cess Records
  // ---------------------------------------------------------------------------
  router.post(
    '/labour-cess-records',
    asyncHandler(async (req, res) => {
      await ensureLabourCessRecordsTable(pool);
      const uid = req.authUser!.workspaceOwnerId;
      const b = req.body ?? {};
      if (!isValidDateStr(String(b.recordDate ?? ''))) {
        res.status(400).json({ error: 'Record Date must use YYYY-MM-DD format.' });
        return;
      }
      const recordType: LabourCessRecordType = (
        BLUEPRINT_LIMITS.LabourCessRecord.recordTypes as readonly string[]
      ).includes(String(b.recordType ?? ''))
        ? (b.recordType as LabourCessRecordType)
        : 'Cess Deducted (Invoice)';
      const challanOrRefNo = clampString(
        String(b.challanOrRefNo ?? ''),
        BLUEPRINT_LIMITS.LabourCessRecord.challanOrRefNo.maxLength,
      );
      if (!challanOrRefNo) {
        res.status(400).json({ error: 'Challan / Reference No is required.' });
        return;
      }
      const rawBankId =
        recordType === 'Cess Deducted (Invoice)' ? '' : String(b.bankAccountId ?? '');
      const bankAccountId = clampString(rawBankId, 128);
      const bankAccountName = bankAccountId
        ? clampString(String(b.bankAccountName ?? ''), 160)
        : '';
      const id = makeId('lcr');
      await pool.query(
        `INSERT INTO labour_cess_records
         (id, owner_id, work_order_id, work_order_no, record_date, record_type, financial_year, challan_or_ref_no, department_name, gross_bill_value, amount, payment_mode, bank_account_id, bank_account_name, remarks, operator_ids, operator_names)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          uid,
          clampString(String(b.workOrderId ?? ''), 128),
          clampString(String(b.workOrderNo ?? ''), BLUEPRINT_LIMITS.LabourCessRecord.workOrderNo.maxLength),
          String(b.recordDate),
          recordType,
          clampString(String(b.financialYear ?? ''), BLUEPRINT_LIMITS.LabourCessRecord.financialYear.maxLength),
          challanOrRefNo,
          clampString(String(b.departmentName ?? ''), BLUEPRINT_LIMITS.LabourCessRecord.departmentName.maxLength),
          toNonNegNumber(b.grossBillValue),
          Math.max(0.01, toNonNegNumber(b.amount)),
          coercePaymentMode(b.paymentMode),
          bankAccountId,
          bankAccountName,
          clampString(String(b.remarks ?? ''), BLUEPRINT_LIMITS.LabourCessRecord.remarks.maxLength),
          JSON.stringify(normalizeOperatorIds(b.operatorIds)),
          JSON.stringify(normalizeOperatorNames(b.operatorNames)),
        ],
      );
      res.status(201).json({ id });
    }),
  );

  router.patch(
    '/labour-cess-records/:id',
    asyncHandler(async (req, res) => {
      await ensureLabourCessRecordsTable(pool);
      const b = req.body ?? {};
      if (!isValidDateStr(String(b.recordDate ?? ''))) {
        res.status(400).json({ error: 'Record Date must use YYYY-MM-DD format.' });
        return;
      }
      const recordType: LabourCessRecordType = (
        BLUEPRINT_LIMITS.LabourCessRecord.recordTypes as readonly string[]
      ).includes(String(b.recordType ?? ''))
        ? (b.recordType as LabourCessRecordType)
        : 'Cess Deducted (Invoice)';
      const challanOrRefNo = clampString(
        String(b.challanOrRefNo ?? ''),
        BLUEPRINT_LIMITS.LabourCessRecord.challanOrRefNo.maxLength,
      );
      if (!challanOrRefNo) {
        res.status(400).json({ error: 'Challan / Reference No is required.' });
        return;
      }
      const rawBankId =
        recordType === 'Cess Deducted (Invoice)' ? '' : String(b.bankAccountId ?? '');
      const bankAccountId = clampString(rawBankId, 128);
      const bankAccountName = bankAccountId
        ? clampString(String(b.bankAccountName ?? ''), 160)
        : '';
      const hasOps =
        Object.prototype.hasOwnProperty.call(b, 'operatorIds') ||
        Object.prototype.hasOwnProperty.call(b, 'operatorNames');
      await pool.query(
        `UPDATE labour_cess_records SET
           work_order_id = ?, work_order_no = ?, record_date = ?, record_type = ?,
           financial_year = ?, challan_or_ref_no = ?, department_name = ?, gross_bill_value = ?,
           amount = ?, payment_mode = ?, bank_account_id = ?, bank_account_name = ?, remarks = ?,
           operator_ids = COALESCE(?, operator_ids), operator_names = COALESCE(?, operator_names)
         WHERE id = ? AND owner_id = ?`,
        [
          clampString(String(b.workOrderId ?? ''), 128),
          clampString(String(b.workOrderNo ?? ''), BLUEPRINT_LIMITS.LabourCessRecord.workOrderNo.maxLength),
          String(b.recordDate),
          recordType,
          clampString(String(b.financialYear ?? ''), BLUEPRINT_LIMITS.LabourCessRecord.financialYear.maxLength),
          challanOrRefNo,
          clampString(String(b.departmentName ?? ''), BLUEPRINT_LIMITS.LabourCessRecord.departmentName.maxLength),
          toNonNegNumber(b.grossBillValue),
          Math.max(0.01, toNonNegNumber(b.amount)),
          coercePaymentMode(b.paymentMode),
          bankAccountId,
          bankAccountName,
          clampString(String(b.remarks ?? ''), BLUEPRINT_LIMITS.LabourCessRecord.remarks.maxLength),
          hasOps ? JSON.stringify(normalizeOperatorIds(b.operatorIds)) : null,
          hasOps ? JSON.stringify(normalizeOperatorNames(b.operatorNames)) : null,
          req.params.id,
          req.authUser!.workspaceOwnerId,
        ],
      );
      res.json({ ok: true });
    }),
  );

  router.delete(
    '/labour-cess-records/:id',
    asyncHandler(async (req, res) => {
      await ensureLabourCessRecordsTable(pool);
      await pool.query('DELETE FROM labour_cess_records WHERE id = ? AND owner_id = ?', [
        req.params.id,
        req.authUser!.workspaceOwnerId,
      ]);
      res.json({ ok: true });
    }),
  );

  // ---------------------------------------------------------------------------
  // Loans
  // ---------------------------------------------------------------------------
  router.post(
    '/loans',
    asyncHandler(async (req, res) => {
      const uid = req.authUser!.workspaceOwnerId;
      const b = req.body ?? {};
      if (!isValidDateStr(String(b.loanDate ?? ''))) {
        res.status(400).json({ error: 'Loan Date must use YYYY-MM-DD format.' });
        return;
      }
      const loanAmount = Math.max(0.01, toNonNegNumber(b.loanAmount));
      const { repayments, paidAmount, paidDate, paymentMode, status } = sanitizeLoanRepayments(
        Array.isArray(b.repayments) ? (b.repayments as LoanRepaymentEntry[]) : [],
        loanAmount,
      );
      const bankAccountId = clampString(String(b.bankAccountId ?? ''), 128);
      const bankAccountName = bankAccountId ? clampString(String(b.bankAccountName ?? ''), 160) : '';
      const finalPaymentMode = coerceLoanPaymentMode(b.paymentMode);
      const operatorIds = normalizeOperatorIds(b.operatorIds);
      const operatorNames = normalizeOperatorNames(b.operatorNames);
      const id = makeId('ln');
      await pool.query(
        `INSERT INTO loans
         (id, owner_id, borrower_name, loan_amount, loan_date, custom_field_label, custom_field_value, paid_amount, paid_date, payment_mode, bank_account_id, bank_account_name, repayments, payment_details, status, operator_ids, operator_names)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          uid,
          clampString(String(b.borrowerName ?? ''), BLUEPRINT_LIMITS.Loan.borrowerName.maxLength),
          loanAmount,
          String(b.loanDate),
          clampString(String(b.customFieldLabel ?? ''), BLUEPRINT_LIMITS.Loan.customFieldLabel.maxLength),
          clampString(String(b.customFieldValue ?? ''), BLUEPRINT_LIMITS.Loan.customFieldValue.maxLength),
          paidAmount,
          paidDate,
          finalPaymentMode,
          bankAccountId,
          bankAccountName,
          JSON.stringify(repayments),
          clampString(String(b.paymentDetails ?? ''), BLUEPRINT_LIMITS.Loan.paymentDetails.maxLength),
          status,
          JSON.stringify(operatorIds),
          JSON.stringify(operatorNames),
        ],
      );
      res.status(201).json({ id });
    }),
  );

  router.patch(
    '/loans/:id',
    asyncHandler(async (req, res) => {
      const b = req.body ?? {};
      if (!isValidDateStr(String(b.loanDate ?? ''))) {
        res.status(400).json({ error: 'Loan Date must use YYYY-MM-DD format.' });
        return;
      }
      const loanAmount = Math.max(0.01, toNonNegNumber(b.loanAmount));
      const { repayments, paidAmount, paidDate, paymentMode, status } = sanitizeLoanRepayments(
        Array.isArray(b.repayments) ? (b.repayments as LoanRepaymentEntry[]) : [],
        loanAmount,
      );
      const bankAccountId = clampString(String(b.bankAccountId ?? ''), 128);
      const bankAccountName = bankAccountId ? clampString(String(b.bankAccountName ?? ''), 160) : '';
      const finalPaymentMode = coerceLoanPaymentMode(b.paymentMode);
      const hasOpIds = b.operatorIds !== undefined;
      const hasOpNames = b.operatorNames !== undefined;
      const operatorIdsJson = hasOpIds ? JSON.stringify(normalizeOperatorIds(b.operatorIds)) : null;
      const operatorNamesJson = hasOpNames ? JSON.stringify(normalizeOperatorNames(b.operatorNames)) : null;
      await pool.query(
        `UPDATE loans SET
           borrower_name = ?, loan_amount = ?, loan_date = ?, custom_field_label = ?, custom_field_value = ?,
           paid_amount = ?, paid_date = ?, payment_mode = ?, bank_account_id = ?, bank_account_name = ?, repayments = ?, payment_details = ?, status = ?,
           operator_ids = COALESCE(?, operator_ids), operator_names = COALESCE(?, operator_names)
         WHERE id = ? AND owner_id = ?`,
        [
          clampString(String(b.borrowerName ?? ''), BLUEPRINT_LIMITS.Loan.borrowerName.maxLength),
          loanAmount,
          String(b.loanDate),
          clampString(String(b.customFieldLabel ?? ''), BLUEPRINT_LIMITS.Loan.customFieldLabel.maxLength),
          clampString(String(b.customFieldValue ?? ''), BLUEPRINT_LIMITS.Loan.customFieldValue.maxLength),
          paidAmount,
          paidDate,
          finalPaymentMode,
          bankAccountId,
          bankAccountName,
          JSON.stringify(repayments),
          clampString(String(b.paymentDetails ?? ''), BLUEPRINT_LIMITS.Loan.paymentDetails.maxLength),
          status,
          operatorIdsJson,
          operatorNamesJson,
          req.params.id,
          req.authUser!.workspaceOwnerId,
        ],
      );
      res.json({ ok: true });
    }),
  );

  router.patch(
    '/loans/:id/repayment',
    asyncHandler(async (req, res) => {
      const b = req.body ?? {};
      const safeLoanAmount = Math.max(0.01, toNonNegNumber(b.loanAmount));
      const { repayments, paidAmount, paidDate, paymentMode, status } = sanitizeLoanRepayments(
        Array.isArray(b.repayments) ? (b.repayments as LoanRepaymentEntry[]) : [],
        safeLoanAmount,
      );
      await pool.query(
        `UPDATE loans SET paid_amount = ?, paid_date = ?, payment_mode = ?, repayments = ?, payment_details = ?, status = ?
         WHERE id = ? AND owner_id = ?`,
        [
          paidAmount,
          paidDate,
          paymentMode,
          JSON.stringify(repayments),
          clampString(String(b.paymentDetails ?? ''), BLUEPRINT_LIMITS.Loan.paymentDetails.maxLength),
          status,
          req.params.id,
          req.authUser!.workspaceOwnerId,
        ],
      );
      res.json({ ok: true });
    }),
  );

  router.delete(
    '/loans/:id',
    asyncHandler(async (req, res) => {
      await pool.query('DELETE FROM loans WHERE id = ? AND owner_id = ?', [
        req.params.id,
        req.authUser!.workspaceOwnerId,
      ]);
      res.json({ ok: true });
    }),
  );

  // ---------------------------------------------------------------------------
  // Loan Expenses
  // ---------------------------------------------------------------------------
  router.post(
    '/loan-expenses',
    asyncHandler(async (req, res) => {
      const uid = req.authUser!.workspaceOwnerId;
      const b = req.body ?? {};
      if (!isValidDateStr(String(b.expenseDate ?? ''))) {
        res.status(400).json({ error: 'Expense Date must use YYYY-MM-DD format.' });
        return;
      }
      const loanId = clampString(String(b.loanId ?? '').trim(), 128);
      const clientName = clampString(
        String(b.clientName ?? '').trim(),
        BLUEPRINT_LIMITS.LoanExpense.clientName.maxLength,
      );
      const borrowerName = clampString(
        String(b.borrowerName ?? '').trim(),
        BLUEPRINT_LIMITS.LoanExpense.borrowerName.maxLength,
      );
      if (!loanId || !borrowerName || !clientName) {
        res.status(400).json({ error: 'Loan, Borrower Name, and Client Name are required.' });
        return;
      }
      const [loanCheck] = await pool.query<RowDataPacket[]>(
        'SELECT id FROM loans WHERE id = ? AND owner_id = ? LIMIT 1',
        [loanId, uid],
      );
      if (loanCheck.length === 0) {
        res.status(404).json({ error: 'Selected loan record was not found.' });
        return;
      }
      const amount = Math.max(0.01, toNonNegNumber(b.amount));
      const expenseType: LoanExpenseType = (
        BLUEPRINT_LIMITS.LoanExpense.expenseTypes as readonly string[]
      ).includes(String(b.expenseType ?? ''))
        ? (b.expenseType as LoanExpenseType)
        : 'Misc Exp';
      const title = clampString(String(b.title ?? ''), BLUEPRINT_LIMITS.LoanExpense.title.maxLength);
      const paidTo = clampString(String(b.paidTo ?? ''), BLUEPRINT_LIMITS.LoanExpense.paidTo.maxLength);
      const projectExpenseId = clampString(
        String(b.projectExpenseId ?? ''),
        BLUEPRINT_LIMITS.LoanExpense.projectExpenseId.maxLength,
      );
      const vendorId = clampString(
        String(b.vendorId ?? ''),
        BLUEPRINT_LIMITS.LoanExpense.vendorId.maxLength,
      );
      const vendorName = vendorId
        ? clampString(String(b.vendorName ?? ''), BLUEPRINT_LIMITS.LoanExpense.vendorName.maxLength)
        : '';
      const status = String(b.status ?? '') === 'Unpaid' ? 'Unpaid' : 'Paid';
      const bankAccountId = clampString(String(b.bankAccountId ?? ''), 128);
      const bankAccountName = bankAccountId
        ? clampString(String(b.bankAccountName ?? ''), 160)
        : '';
      const id = makeId('lnx');
      await pool.query(
        `INSERT INTO loan_expenses
         (id, owner_id, loan_id, borrower_name, work_order_id, work_order_no, client_name, expense_date, expense_type, title, paid_to, project_expense_id, vendor_id, vendor_name, status, amount, payment_mode, bank_account_id, bank_account_name, remarks)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          uid,
          loanId,
          borrowerName,
          clampString(String(b.workOrderId ?? ''), 128),
          clampString(String(b.workOrderNo ?? ''), BLUEPRINT_LIMITS.LoanExpense.workOrderNo.maxLength),
          clientName,
          String(b.expenseDate),
          expenseType,
          title,
          paidTo,
          projectExpenseId,
          vendorId,
          vendorName,
          status,
          amount,
          coerceLoanPaymentMode(b.paymentMode),
          bankAccountId,
          bankAccountName,
          clampString(String(b.remarks ?? ''), BLUEPRINT_LIMITS.LoanExpense.remarks.maxLength),
        ],
      );
      res.status(201).json({ id });
    }),
  );

  router.patch(
    '/loan-expenses/:id',
    asyncHandler(async (req, res) => {
      const uid = req.authUser!.workspaceOwnerId;
      const b = req.body ?? {};
      if (!isValidDateStr(String(b.expenseDate ?? ''))) {
        res.status(400).json({ error: 'Expense Date must use YYYY-MM-DD format.' });
        return;
      }
      const loanId = clampString(String(b.loanId ?? '').trim(), 128);
      const clientName = clampString(
        String(b.clientName ?? '').trim(),
        BLUEPRINT_LIMITS.LoanExpense.clientName.maxLength,
      );
      const borrowerName = clampString(
        String(b.borrowerName ?? '').trim(),
        BLUEPRINT_LIMITS.LoanExpense.borrowerName.maxLength,
      );
      if (!loanId || !borrowerName || !clientName) {
        res.status(400).json({ error: 'Loan, Borrower Name, and Client Name are required.' });
        return;
      }
      const [loanCheck] = await pool.query<RowDataPacket[]>(
        'SELECT id FROM loans WHERE id = ? AND owner_id = ? LIMIT 1',
        [loanId, uid],
      );
      if (loanCheck.length === 0) {
        res.status(404).json({ error: 'Selected loan record was not found.' });
        return;
      }
      const amount = Math.max(0.01, toNonNegNumber(b.amount));
      const expenseType: LoanExpenseType = (
        BLUEPRINT_LIMITS.LoanExpense.expenseTypes as readonly string[]
      ).includes(String(b.expenseType ?? ''))
        ? (b.expenseType as LoanExpenseType)
        : 'Misc Exp';
      const title = clampString(String(b.title ?? ''), BLUEPRINT_LIMITS.LoanExpense.title.maxLength);
      const paidTo = clampString(String(b.paidTo ?? ''), BLUEPRINT_LIMITS.LoanExpense.paidTo.maxLength);
      const projectExpenseId = clampString(
        String(b.projectExpenseId ?? ''),
        BLUEPRINT_LIMITS.LoanExpense.projectExpenseId.maxLength,
      );
      const vendorId = clampString(
        String(b.vendorId ?? ''),
        BLUEPRINT_LIMITS.LoanExpense.vendorId.maxLength,
      );
      const vendorName = vendorId
        ? clampString(String(b.vendorName ?? ''), BLUEPRINT_LIMITS.LoanExpense.vendorName.maxLength)
        : '';
      const status = String(b.status ?? '') === 'Unpaid' ? 'Unpaid' : 'Paid';
      const bankAccountId = clampString(String(b.bankAccountId ?? ''), 128);
      const bankAccountName = bankAccountId
        ? clampString(String(b.bankAccountName ?? ''), 160)
        : '';
      await pool.query(
        `UPDATE loan_expenses SET
           loan_id = ?, borrower_name = ?, work_order_id = ?, work_order_no = ?, client_name = ?,
           expense_date = ?, expense_type = ?, title = ?, paid_to = ?, project_expense_id = ?,
           vendor_id = ?, vendor_name = ?, status = ?, amount = ?, payment_mode = ?, bank_account_id = ?, bank_account_name = ?, remarks = ?
         WHERE id = ? AND owner_id = ?`,
        [
          loanId,
          borrowerName,
          clampString(String(b.workOrderId ?? ''), 128),
          clampString(String(b.workOrderNo ?? ''), BLUEPRINT_LIMITS.LoanExpense.workOrderNo.maxLength),
          clientName,
          String(b.expenseDate),
          expenseType,
          title,
          paidTo,
          projectExpenseId,
          vendorId,
          vendorName,
          status,
          amount,
          coerceLoanPaymentMode(b.paymentMode),
          bankAccountId,
          bankAccountName,
          clampString(String(b.remarks ?? ''), BLUEPRINT_LIMITS.LoanExpense.remarks.maxLength),
          req.params.id,
          uid,
        ],
      );
      res.json({ ok: true });
    }),
  );

  router.delete(
    '/loan-expenses/:id',
    asyncHandler(async (req, res) => {
      await pool.query('DELETE FROM loan_expenses WHERE id = ? AND owner_id = ?', [
        req.params.id,
        req.authUser!.workspaceOwnerId,
      ]);
      res.json({ ok: true });
    }),
  );

  // ---------------------------------------------------------------------------
  // Bank Accounts
  // ---------------------------------------------------------------------------
  router.post(
    '/bank-accounts',
    asyncHandler(async (req, res) => {
      await ensureBankAccountsTable(pool);
      const uid = req.authUser!.workspaceOwnerId;
      const b = req.body ?? {};
      const bankName = clampString(String(b.bankName ?? ''), BLUEPRINT_LIMITS.BankAccount.bankName.maxLength);
      const accountHolderName = clampString(
        String(b.accountHolderName ?? ''),
        BLUEPRINT_LIMITS.BankAccount.accountHolderName.maxLength,
      );
      const accountNumber = clampString(
        String(b.accountNumber ?? ''),
        BLUEPRINT_LIMITS.BankAccount.accountNumber.maxLength,
      );
      const ifscCode = clampString(
        String(b.ifscCode ?? '').toUpperCase(),
        BLUEPRINT_LIMITS.BankAccount.ifscCode.maxLength,
      );
      if (!bankName || !accountHolderName || !accountNumber || ifscCode.length < 4) {
        res.status(400).json({ error: 'Bank Name, Account Holder, Account Number, and IFSC Code are required.' });
        return;
      }
      const accountType: BankAccountType = (
        BLUEPRINT_LIMITS.BankAccount.accountTypes as readonly string[]
      ).includes(String(b.accountType ?? ''))
        ? (String(b.accountType) as BankAccountType)
        : 'Current';
      const status: BankAccountStatus = (
        BLUEPRINT_LIMITS.BankAccount.statuses as readonly string[]
      ).includes(String(b.status ?? ''))
        ? (String(b.status) as BankAccountStatus)
        : 'Active';
      const id = makeId('bnk');
      await pool.query(
        `INSERT INTO bank_accounts
         (id, owner_id, bank_name, account_holder_name, account_number, ifsc_code, branch_name, account_type, opening_balance, upi_id, status, remarks)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          uid,
          bankName,
          accountHolderName,
          accountNumber,
          ifscCode,
          clampString(String(b.branchName ?? ''), BLUEPRINT_LIMITS.BankAccount.branchName.maxLength),
          accountType,
          toNonNegNumber(b.openingBalance),
          clampString(String(b.upiId ?? ''), BLUEPRINT_LIMITS.BankAccount.upiId.maxLength),
          status,
          clampString(String(b.remarks ?? ''), BLUEPRINT_LIMITS.BankAccount.remarks.maxLength),
        ],
      );
      res.status(201).json({ id });
    }),
  );

  router.patch(
    '/bank-accounts/:id',
    asyncHandler(async (req, res) => {
      await ensureBankAccountsTable(pool);
      const uid = req.authUser!.workspaceOwnerId;
      const b = req.body ?? {};
      const bankName = clampString(String(b.bankName ?? ''), BLUEPRINT_LIMITS.BankAccount.bankName.maxLength);
      const accountHolderName = clampString(
        String(b.accountHolderName ?? ''),
        BLUEPRINT_LIMITS.BankAccount.accountHolderName.maxLength,
      );
      const accountNumber = clampString(
        String(b.accountNumber ?? ''),
        BLUEPRINT_LIMITS.BankAccount.accountNumber.maxLength,
      );
      const ifscCode = clampString(
        String(b.ifscCode ?? '').toUpperCase(),
        BLUEPRINT_LIMITS.BankAccount.ifscCode.maxLength,
      );
      if (!bankName || !accountHolderName || !accountNumber || ifscCode.length < 4) {
        res.status(400).json({ error: 'Bank Name, Account Holder, Account Number, and IFSC Code are required.' });
        return;
      }
      const accountType: BankAccountType = (
        BLUEPRINT_LIMITS.BankAccount.accountTypes as readonly string[]
      ).includes(String(b.accountType ?? ''))
        ? (String(b.accountType) as BankAccountType)
        : 'Current';
      const status: BankAccountStatus = (
        BLUEPRINT_LIMITS.BankAccount.statuses as readonly string[]
      ).includes(String(b.status ?? ''))
        ? (String(b.status) as BankAccountStatus)
        : 'Active';
      await pool.query(
        `UPDATE bank_accounts SET
           bank_name = ?, account_holder_name = ?, account_number = ?, ifsc_code = ?,
           branch_name = ?, account_type = ?, opening_balance = ?, upi_id = ?,
           status = ?, remarks = ?
         WHERE id = ? AND owner_id = ?`,
        [
          bankName,
          accountHolderName,
          accountNumber,
          ifscCode,
          clampString(String(b.branchName ?? ''), BLUEPRINT_LIMITS.BankAccount.branchName.maxLength),
          accountType,
          toNonNegNumber(b.openingBalance),
          clampString(String(b.upiId ?? ''), BLUEPRINT_LIMITS.BankAccount.upiId.maxLength),
          status,
          clampString(String(b.remarks ?? ''), BLUEPRINT_LIMITS.BankAccount.remarks.maxLength),
          req.params.id,
          uid,
        ],
      );
      res.json({ ok: true });
    }),
  );

  router.delete(
    '/bank-accounts/:id',
    asyncHandler(async (req, res) => {
      await ensureBankAccountsTable(pool);
      await pool.query('DELETE FROM bank_accounts WHERE id = ? AND owner_id = ?', [
        req.params.id,
        req.authUser!.workspaceOwnerId,
      ]);
      res.json({ ok: true });
    }),
  );

  // ---------------------------------------------------------------------------
  // Bank Transactions (Manual Credit / Debit Statement Log)
  // ---------------------------------------------------------------------------
  router.post(
    '/bank-transactions',
    asyncHandler(async (req, res) => {
      await ensureBankAccountsTable(pool);
      await ensureBankTransactionsTable(pool);
      const uid = req.authUser!.workspaceOwnerId;
      const b = req.body ?? {};
      const bankAccountId = clampString(String(b.bankAccountId ?? ''), BLUEPRINT_LIMITS.id.maxLength);
      if (!bankAccountId) {
        res.status(400).json({ error: 'Bank account is required.' });
        return;
      }
      const bankAccountName = clampString(
        String(b.bankAccountName ?? 'Bank Account'),
        BLUEPRINT_LIMITS.BankTransaction.bankAccountName.maxLength,
      );
      const txDate = isValidDateStr(String(b.txDate ?? '')) ? String(b.txDate) : todayIsoDate();
      const txType: BankTxType = b.txType === 'Debit' ? 'Debit' : 'Credit';
      const amount = Math.max(0.01, toNonNegNumber(b.amount));
      const paymentMode: PaymentMode = (
        BLUEPRINT_LIMITS.BankTransaction.paymentModes as readonly string[]
      ).includes(String(b.paymentMode ?? ''))
        ? (String(b.paymentMode) as PaymentMode)
        : 'Bank Transfer';
      const referenceNo = clampString(
        String(b.referenceNo ?? ''),
        BLUEPRINT_LIMITS.BankTransaction.referenceNo.maxLength,
      );
      const description = clampString(
        String(b.description ?? ''),
        BLUEPRINT_LIMITS.BankTransaction.description.maxLength,
      );
      const balanceAfter = toNonNegNumber(b.balanceAfter);
      const operatorIds = normalizeBankTxOperatorIds(b.operatorIds);
      const operatorNames =
        operatorIds.length > 0 ? normalizeBankTxOperatorNames(b.operatorNames) : [];
      const id = makeId('btx');
      await pool.query(
        `INSERT INTO bank_transactions
         (id, owner_id, bank_account_id, bank_account_name, tx_date, tx_type, amount, payment_mode, reference_no, description, balance_after, operator_ids, operator_names)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          uid,
          bankAccountId,
          bankAccountName,
          txDate,
          txType,
          amount,
          paymentMode,
          referenceNo,
          description,
          balanceAfter,
          JSON.stringify(operatorIds),
          JSON.stringify(operatorNames),
        ],
      );
      res.status(201).json({ id });
    }),
  );

  router.delete(
    '/bank-transactions/:id',
    asyncHandler(async (req, res) => {
      await ensureBankTransactionsTable(pool);
      await pool.query('DELETE FROM bank_transactions WHERE id = ? AND owner_id = ?', [
        req.params.id,
        req.authUser!.workspaceOwnerId,
      ]);
      res.json({ ok: true });
    }),
  );

  // ---------------------------------------------------------------------------
  // Firm Official Documents + Binary Storage
  // ---------------------------------------------------------------------------
  router.post(
    '/firm-documents',
    asyncHandler(async (req, res) => {
      const uid = req.authUser!.workspaceOwnerId;
      const b = req.body ?? {};
      const normalizedType = clampString(
        String(b.documentType ?? ''),
        BLUEPRINT_LIMITS.FirmDocument.documentType.maxLength,
      );
      const effectiveExpiryDate = (
        BLUEPRINT_LIMITS.FirmDocument.noExpiryTypes as readonly string[]
      ).includes(normalizedType)
        ? ''
        : String(b.expiryDate ?? '');
      if (
        !isValidOptionalDateStr(String(b.issueDate ?? '')) ||
        !isValidOptionalDateStr(effectiveExpiryDate)
      ) {
        res.status(400).json({ error: 'Issue Date and Expiry Date must use YYYY-MM-DD format.' });
        return;
      }

      const id = makeId('doc');
      await pool.query(
        `INSERT INTO firm_documents
         (id, owner_id, document_type, document_title, document_number, issuing_authority, issue_date, expiry_date, file_name, file_type, file_size, has_local_file, has_cloud_file, chunk_count, remarks)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?)`,
        [
          id,
          uid,
          normalizedType,
          clampString(String(b.documentTitle ?? ''), BLUEPRINT_LIMITS.FirmDocument.documentTitle.maxLength),
          clampString(String(b.documentNumber ?? ''), BLUEPRINT_LIMITS.FirmDocument.documentNumber.maxLength),
          clampString(String(b.issuingAuthority ?? ''), BLUEPRINT_LIMITS.FirmDocument.issuingAuthority.maxLength),
          String(b.issueDate ?? ''),
          effectiveExpiryDate,
          clampString(String(b.fileName ?? ''), BLUEPRINT_LIMITS.FirmDocument.fileName.maxLength),
          clampString(String(b.fileType ?? 'application/pdf'), BLUEPRINT_LIMITS.FirmDocument.fileType.maxLength),
          toNonNegNumber(b.fileSize),
          b.hasLocalFile ? 1 : 0,
          clampString(String(b.remarks ?? ''), BLUEPRINT_LIMITS.FirmDocument.remarks.maxLength),
        ],
      );
      res.status(201).json({ id });
    }),
  );

  router.patch(
    '/firm-documents/:id',
    asyncHandler(async (req, res) => {
      const uid = req.authUser!.workspaceOwnerId;
      const b = req.body ?? {};
      const normalizedType = clampString(
        String(b.documentType ?? ''),
        BLUEPRINT_LIMITS.FirmDocument.documentType.maxLength,
      );
      const effectiveExpiryDate = (
        BLUEPRINT_LIMITS.FirmDocument.noExpiryTypes as readonly string[]
      ).includes(normalizedType)
        ? ''
        : String(b.expiryDate ?? '');
      if (
        !isValidOptionalDateStr(String(b.issueDate ?? '')) ||
        !isValidOptionalDateStr(effectiveExpiryDate)
      ) {
        res.status(400).json({ error: 'Issue Date and Expiry Date must use YYYY-MM-DD format.' });
        return;
      }
      await pool.query(
        `UPDATE firm_documents SET
           document_type = ?, document_title = ?, document_number = ?, issuing_authority = ?,
           issue_date = ?, expiry_date = ?, file_name = ?, file_type = ?, file_size = ?,
           has_local_file = ?, has_cloud_file = ?, chunk_count = ?, remarks = ?
         WHERE id = ? AND owner_id = ?`,
        [
          normalizedType,
          clampString(String(b.documentTitle ?? ''), BLUEPRINT_LIMITS.FirmDocument.documentTitle.maxLength),
          clampString(String(b.documentNumber ?? ''), BLUEPRINT_LIMITS.FirmDocument.documentNumber.maxLength),
          clampString(String(b.issuingAuthority ?? ''), BLUEPRINT_LIMITS.FirmDocument.issuingAuthority.maxLength),
          String(b.issueDate ?? ''),
          effectiveExpiryDate,
          clampString(String(b.fileName ?? ''), BLUEPRINT_LIMITS.FirmDocument.fileName.maxLength),
          clampString(String(b.fileType ?? 'application/pdf'), BLUEPRINT_LIMITS.FirmDocument.fileType.maxLength),
          toNonNegNumber(b.fileSize),
          b.hasLocalFile ? 1 : 0,
          b.hasCloudFile ? 1 : 0,
          Number(b.chunkCount ?? 0),
          clampString(String(b.remarks ?? ''), BLUEPRINT_LIMITS.FirmDocument.remarks.maxLength),
          req.params.id,
          uid,
        ],
      );
      res.json({ ok: true });
    }),
  );

  router.post(
    '/firm-documents/:id/file',
    asyncHandler(async (req, res) => {
      const uid = req.authUser!.workspaceOwnerId;
      const docId = String(req.params.id);
      const dataBase64 = String(req.body?.dataBase64 ?? '');
      if (!dataBase64) {
        res.status(400).json({ error: 'Missing file payload.' });
        return;
      }
      const buffer = Buffer.from(dataBase64, 'base64');
      if (buffer.length === 0) {
        res.status(400).json({ error: 'Uploaded file is empty.' });
        return;
      }
      if (buffer.length > BLUEPRINT_LIMITS.FirmDocument.maxFileBytes) {
        res.status(400).json({ error: 'File size must be 25 MB or less.' });
        return;
      }

      const [ownerRows] = await pool.query<RowDataPacket[]>(
        'SELECT file_name, file_type FROM firm_documents WHERE id = ? AND owner_id = ? LIMIT 1',
        [docId, uid],
      );
      if (!ownerRows[0]) {
        res.status(404).json({ error: 'Document record not found.' });
        return;
      }

      const fileName = clampString(
        String(req.body?.fileName ?? ownerRows[0].file_name ?? 'document.bin'),
        255,
      );
      const fileType = clampString(
        String(req.body?.fileType ?? ownerRows[0].file_type ?? 'application/octet-stream'),
        120,
      );

      await pool.query(
        `INSERT INTO firm_document_files (doc_id, owner_id, file_name, file_type, file_size, file_data)
         VALUES (?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           file_name = VALUES(file_name),
           file_type = VALUES(file_type),
           file_size = VALUES(file_size),
           file_data = VALUES(file_data)`,
        [docId, uid, fileName, fileType, buffer.length, buffer],
      );
      await pool.query(
        'UPDATE firm_documents SET file_name = ?, file_type = ?, file_size = ?, has_cloud_file = 1, chunk_count = 1 WHERE id = ? AND owner_id = ?',
        [fileName, fileType, buffer.length, docId, uid],
      );
      res.json({ ok: true, chunkCount: 1, fileSize: buffer.length });
    }),
  );

  router.get(
    '/firm-documents/:id/file',
    asyncHandler(async (req, res) => {
      const uid = req.authUser!.workspaceOwnerId;
      const [rows] = await pool.query<RowDataPacket[]>(
        'SELECT file_name, file_type, file_data FROM firm_document_files WHERE doc_id = ? AND owner_id = ? LIMIT 1',
        [req.params.id, uid],
      );
      const row = rows[0];
      if (!row || !row.file_data) {
        res.status(404).json({ error: 'File not found in MariaDB storage.' });
        return;
      }
      const fileType = String(row.file_type || 'application/octet-stream');
      const fileName = String(row.file_name || 'document').replace(/["\r\n]/g, '');
      res.setHeader('Content-Type', fileType);
      res.setHeader('Content-Disposition', `inline; filename="${fileName}"`);
      res.send(row.file_data);
    }),
  );

  router.delete(
    '/firm-documents/:id',
    asyncHandler(async (req, res) => {
      const uid = req.authUser!.workspaceOwnerId;
      await pool.query('DELETE FROM firm_document_files WHERE doc_id = ? AND owner_id = ?', [
        req.params.id,
        uid,
      ]);
      await pool.query('DELETE FROM firm_documents WHERE id = ? AND owner_id = ?', [
        req.params.id,
        uid,
      ]);
      res.json({ ok: true });
    }),
  );

  // ---------------------------------------------------------------------------
  // Invoices
  // ---------------------------------------------------------------------------
  router.post(
    '/invoices',
    asyncHandler(async (req, res) => {
      const uid = req.authUser!.workspaceOwnerId;
      const fields = buildSanitizedInvoiceFields((req.body ?? {}) as Record<string, unknown>);
      const id = makeId('inv');

      await pool.query(
        `INSERT INTO invoices
         (id, owner_id, work_order_id, work_order_no, invoice_no, invoice_date, supplier_name, supplier_address, supplier_gstin, supplier_pan, supplier_state, supplier_state_code, supplier_contact, billed_to_name, billed_to_address, billed_to_gstin, billed_to_pan, buyers_order_no, buyers_order_date, mb_no, page_no, receipt_voucher_no, receipt_voucher_date, date_of_completion, po_no, po_date, items, total_taxable_amount, total_cgst_amount, total_sgst_amount, total_invoice_value, rounded_off_total, amount_in_words, bank_name, bank_account_no, bank_ifsc, jurisdiction_note, certification_note, status, gst_hold_status, gst_hold_amount, gst_released_date, gst_released_bank_account_id, gst_released_bank_name, operator_ids, operator_names)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          uid,
          fields.workOrderId,
          fields.workOrderNo,
          fields.invoiceNo,
          fields.invoiceDate,
          fields.supplierName,
          fields.supplierAddress,
          fields.supplierGstin,
          fields.supplierPan,
          fields.supplierState,
          fields.supplierStateCode,
          fields.supplierContact,
          fields.billedToName,
          fields.billedToAddress,
          fields.billedToGstin,
          fields.billedToPan,
          fields.buyersOrderNo,
          fields.buyersOrderDate,
          fields.mbNo,
          fields.pageNo,
          fields.receiptVoucherNo,
          fields.receiptVoucherDate,
          fields.dateOfCompletion,
          fields.poNo,
          fields.poDate,
          JSON.stringify(fields.items),
          fields.totalTaxableAmount,
          fields.totalCgstAmount,
          fields.totalSgstAmount,
          fields.totalInvoiceValue,
          fields.roundedOffTotal,
          fields.amountInWords,
          fields.bankName,
          fields.bankAccountNo,
          fields.bankIfsc,
          fields.jurisdictionNote,
          fields.certificationNote,
          fields.status,
          fields.gstHoldStatus,
          fields.gstHoldAmount,
          fields.gstReleasedDate,
          fields.gstReleasedBankAccountId,
          fields.gstReleasedBankName,
          JSON.stringify(fields.operatorIds),
          JSON.stringify(fields.operatorNames),
        ],
      );
      res.status(201).json({ id });
    }),
  );

  router.patch(
    '/invoices/:id',
    asyncHandler(async (req, res) => {
      const uid = req.authUser!.workspaceOwnerId;
      const [existing] = await pool.query<RowDataPacket[]>(
        'SELECT status FROM invoices WHERE id = ? AND owner_id = ? LIMIT 1',
        [req.params.id, uid],
      );
      if (!existing[0]) {
        res.status(404).json({ error: 'Invoice not found.' });
        return;
      }
      const existingStatus = String(existing[0].status ?? '');
      if (existingStatus === 'Paid' || existingStatus === 'Cancelled') {
        res.status(400).json({ error: `Invoice is ${existingStatus} and cannot be edited.` });
        return;
      }

      const body = (req.body ?? {}) as Record<string, unknown>;
      const fields = buildSanitizedInvoiceFields(body);
      const hasOps = Object.prototype.hasOwnProperty.call(body, 'operatorIds') || Object.prototype.hasOwnProperty.call(body, 'operatorNames');
      await pool.query(
        `UPDATE invoices SET
           work_order_id = ?, work_order_no = ?, invoice_no = ?, invoice_date = ?, supplier_name = ?,
           supplier_address = ?, supplier_gstin = ?, supplier_pan = ?, supplier_state = ?,
           supplier_state_code = ?, supplier_contact = ?, billed_to_name = ?, billed_to_address = ?,
           billed_to_gstin = ?, billed_to_pan = ?, buyers_order_no = ?, buyers_order_date = ?,
           mb_no = ?, page_no = ?, receipt_voucher_no = ?, receipt_voucher_date = ?,
           date_of_completion = ?, po_no = ?, po_date = ?, items = ?, total_taxable_amount = ?,
           total_cgst_amount = ?, total_sgst_amount = ?, total_invoice_value = ?, rounded_off_total = ?,
           amount_in_words = ?, bank_name = ?, bank_account_no = ?, bank_ifsc = ?,
           jurisdiction_note = ?, certification_note = ?, status = ?,
           gst_hold_status = ?, gst_hold_amount = ?, gst_released_date = ?,
           gst_released_bank_account_id = ?, gst_released_bank_name = ?,
           operator_ids = COALESCE(?, operator_ids), operator_names = COALESCE(?, operator_names)
         WHERE id = ? AND owner_id = ?`,
        [
          fields.workOrderId,
          fields.workOrderNo,
          fields.invoiceNo,
          fields.invoiceDate,
          fields.supplierName,
          fields.supplierAddress,
          fields.supplierGstin,
          fields.supplierPan,
          fields.supplierState,
          fields.supplierStateCode,
          fields.supplierContact,
          fields.billedToName,
          fields.billedToAddress,
          fields.billedToGstin,
          fields.billedToPan,
          fields.buyersOrderNo,
          fields.buyersOrderDate,
          fields.mbNo,
          fields.pageNo,
          fields.receiptVoucherNo,
          fields.receiptVoucherDate,
          fields.dateOfCompletion,
          fields.poNo,
          fields.poDate,
          JSON.stringify(fields.items),
          fields.totalTaxableAmount,
          fields.totalCgstAmount,
          fields.totalSgstAmount,
          fields.totalInvoiceValue,
          fields.roundedOffTotal,
          fields.amountInWords,
          fields.bankName,
          fields.bankAccountNo,
          fields.bankIfsc,
          fields.jurisdictionNote,
          fields.certificationNote,
          fields.status,
          fields.gstHoldStatus,
          fields.gstHoldAmount,
          fields.gstReleasedDate,
          fields.gstReleasedBankAccountId,
          fields.gstReleasedBankName,
          hasOps ? JSON.stringify(fields.operatorIds) : null,
          hasOps ? JSON.stringify(fields.operatorNames) : null,
          req.params.id,
          uid,
        ],
      );
      res.json({ ok: true });
    }),
  );

  router.patch(
    '/invoices/:id/status',
    asyncHandler(async (req, res) => {
      const uid = req.authUser!.workspaceOwnerId;
      const [existing] = await pool.query<RowDataPacket[]>(
        'SELECT status, gst_hold_status, total_taxable_amount, total_cgst_amount, total_sgst_amount, rounded_off_total FROM invoices WHERE id = ? AND owner_id = ? LIMIT 1',
        [req.params.id, uid],
      );
      if (!existing[0]) {
        res.status(404).json({ error: 'Invoice not found.' });
        return;
      }
      const existingStatus = String(existing[0].status ?? '');
      if (existingStatus === 'Paid' || existingStatus === 'Cancelled') {
        res.status(400).json({ error: `Invoice is ${existingStatus} and cannot be updated.` });
        return;
      }
      const nextStatus = BLUEPRINT_LIMITS.Invoice.statuses.includes(req.body?.status as InvoiceStatus)
        ? (req.body.status as InvoiceStatus)
        : 'Draft';
      const calc = computeApdclBillCalculation({
        totalTaxableAmount: Number(existing[0].total_taxable_amount ?? 0),
        totalCgstAmount: Number(existing[0].total_cgst_amount ?? 0),
        totalSgstAmount: Number(existing[0].total_sgst_amount ?? 0),
        totalAmount: Number(existing[0].rounded_off_total ?? 0),
      });
      const existingHold = String(existing[0].gst_hold_status ?? 'None');
      const requestedHold = String(req.body?.gstHoldStatus ?? '');
      const gstHoldStatus: InvoiceGstHoldStatus =
        nextStatus === 'Cancelled'
          ? 'None'
          : requestedHold === 'Held' || requestedHold === 'Released'
            ? (requestedHold as InvoiceGstHoldStatus)
            : existingHold === 'Held' || existingHold === 'Released'
              ? (existingHold as InvoiceGstHoldStatus)
              : nextStatus === 'Paid' && calc.gstOnHoldAmount > 0
                ? 'Held'
                : 'None';
      const gstHoldAmount =
        nextStatus === 'Cancelled' || gstHoldStatus === 'None'
          ? 0
          : toNonNegNumber(
              req.body?.gstHoldAmount !== undefined ? req.body.gstHoldAmount : calc.gstOnHoldAmount,
            );
      const rawReleasedDate = String(req.body?.releasedDate ?? '');
      const gstReleasedDate =
        nextStatus === 'Paid' && gstHoldStatus === 'Released' && isValidDateStr(rawReleasedDate)
          ? rawReleasedDate
          : '';
      const gstReleasedBankAccountId =
        nextStatus === 'Paid' && gstHoldStatus === 'Released'
          ? clampString(String(req.body?.bankAccountId ?? ''), BLUEPRINT_LIMITS.id.maxLength)
          : '';
      const gstReleasedBankName =
        nextStatus === 'Paid' && gstHoldStatus === 'Released' && gstReleasedBankAccountId
          ? clampString(String(req.body?.bankAccountName ?? ''), 160)
          : '';

      await pool.query(
        `UPDATE invoices
         SET status = ?,
             gst_hold_status = ?,
             gst_hold_amount = ?,
             gst_released_date = ?,
             gst_released_bank_account_id = ?,
             gst_released_bank_name = ?
         WHERE id = ? AND owner_id = ?`,
        [
          nextStatus,
          gstHoldStatus,
          gstHoldAmount,
          gstReleasedDate,
          gstReleasedBankAccountId,
          gstReleasedBankName,
          req.params.id,
          uid,
        ],
      );
      res.json({ ok: true });
    }),
  );

  router.patch(
    '/invoices/:id/release-gst',
    asyncHandler(async (req, res) => {
      const uid = req.authUser!.workspaceOwnerId;
      const b = req.body ?? {};
      const releasedDate = String(b.releasedDate ?? '');
      if (!isValidDateStr(releasedDate)) {
        res.status(400).json({ error: 'GST Release Date must use YYYY-MM-DD format.' });
        return;
      }
      const [existing] = await pool.query<RowDataPacket[]>(
        'SELECT status, gst_hold_status, gst_hold_amount, total_taxable_amount, total_cgst_amount, total_sgst_amount, rounded_off_total FROM invoices WHERE id = ? AND owner_id = ? LIMIT 1',
        [req.params.id, uid],
      );
      if (!existing[0]) {
        res.status(404).json({ error: 'Invoice not found.' });
        return;
      }
      if (String(existing[0].status ?? '') !== 'Paid') {
        res.status(400).json({ error: 'Only Paid invoices can release GST on Hold.' });
        return;
      }
      if (String(existing[0].gst_hold_status ?? 'None') === 'Released') {
        res.status(400).json({ error: 'GST on Hold has already been released for this invoice.' });
        return;
      }
      const calc = computeApdclBillCalculation({
        totalTaxableAmount: Number(existing[0].total_taxable_amount ?? 0),
        totalCgstAmount: Number(existing[0].total_cgst_amount ?? 0),
        totalSgstAmount: Number(existing[0].total_sgst_amount ?? 0),
        totalAmount: Number(existing[0].rounded_off_total ?? 0),
      });
      const gstHoldAmount =
        toNonNegNumber(b.gstHoldAmount ?? existing[0].gst_hold_amount ?? 0) ||
        calc.gstOnHoldAmount;
      const bankAccountId = clampString(String(b.bankAccountId ?? ''), 128);
      const bankAccountName = bankAccountId
        ? clampString(String(b.bankAccountName ?? ''), 160)
        : '';

      await pool.query(
        `UPDATE invoices SET
           gst_hold_status = 'Released',
           gst_hold_amount = ?,
           gst_released_date = ?,
           gst_released_bank_account_id = ?,
           gst_released_bank_name = ?
         WHERE id = ? AND owner_id = ?`,
        [gstHoldAmount, releasedDate, bankAccountId, bankAccountName, req.params.id, uid],
      );
      res.json({ ok: true });
    }),
  );

  router.delete(
    '/invoices/:id',
    asyncHandler(async (req, res) => {
      await pool.query('DELETE FROM invoices WHERE id = ? AND owner_id = ?', [
        req.params.id,
        req.authUser!.workspaceOwnerId,
      ]);
      res.json({ ok: true });
    }),
  );

  // ---------------------------------------------------------------------------
  // Project Bills (Landscape Supply & Erection Bill)
  // ---------------------------------------------------------------------------
  router.post(
    '/project-bills',
    asyncHandler(async (req, res) => {
      await ensureProjectBillsTable(pool);
      const uid = req.authUser!.workspaceOwnerId;
      const fields = buildSanitizedProjectBillFields((req.body ?? {}) as Record<string, unknown>);
      const id = makeId('bill');

      await pool.query(
        `INSERT INTO project_bills
         (id, owner_id, work_order_id, name_of_work, contractor_name, work_order_no, gst_no, bill_no, po_no, book_no, page_no, items, sub_total, cgst_rate, cgst_amount, sgst_rate, sgst_amount, total_amount, rounded_off_total, amount_in_words)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          uid,
          fields.workOrderId,
          fields.nameOfWork,
          fields.contractorName,
          fields.workOrderNo,
          fields.gstNo,
          fields.billNo,
          fields.poNo,
          fields.bookNo,
          fields.pageNo,
          JSON.stringify(fields.items),
          fields.subTotal,
          fields.cgstRate,
          fields.cgstAmount,
          fields.sgstRate,
          fields.sgstAmount,
          fields.totalAmount,
          fields.roundedOffTotal,
          fields.amountInWords,
        ],
      );
      res.status(201).json({ id });
    }),
  );

  router.patch(
    '/project-bills/:id',
    asyncHandler(async (req, res) => {
      await ensureProjectBillsTable(pool);
      const uid = req.authUser!.workspaceOwnerId;
      const [existing] = await pool.query<RowDataPacket[]>(
        'SELECT id FROM project_bills WHERE id = ? AND owner_id = ? LIMIT 1',
        [req.params.id, uid],
      );
      if (!existing[0]) {
        res.status(404).json({ error: 'Project bill not found.' });
        return;
      }

      const fields = buildSanitizedProjectBillFields((req.body ?? {}) as Record<string, unknown>);
      await pool.query(
        `UPDATE project_bills SET
           work_order_id = ?, name_of_work = ?, contractor_name = ?, work_order_no = ?,
           gst_no = ?, bill_no = ?, po_no = ?, book_no = ?, page_no = ?, items = ?,
           sub_total = ?, cgst_rate = ?, cgst_amount = ?, sgst_rate = ?, sgst_amount = ?,
           total_amount = ?, rounded_off_total = ?, amount_in_words = ?
         WHERE id = ? AND owner_id = ?`,
        [
          fields.workOrderId,
          fields.nameOfWork,
          fields.contractorName,
          fields.workOrderNo,
          fields.gstNo,
          fields.billNo,
          fields.poNo,
          fields.bookNo,
          fields.pageNo,
          JSON.stringify(fields.items),
          fields.subTotal,
          fields.cgstRate,
          fields.cgstAmount,
          fields.sgstRate,
          fields.sgstAmount,
          fields.totalAmount,
          fields.roundedOffTotal,
          fields.amountInWords,
          req.params.id,
          uid,
        ],
      );
      res.json({ ok: true });
    }),
  );

  router.delete(
    '/project-bills/:id',
    asyncHandler(async (req, res) => {
      await ensureProjectBillsTable(pool);
      await pool.query('DELETE FROM project_bills WHERE id = ? AND owner_id = ?', [
        req.params.id,
        req.authUser!.workspaceOwnerId,
      ]);
      res.json({ ok: true });
    }),
  );

  // ---------------------------------------------------------------------------
  // Sample Seed Data
  // ---------------------------------------------------------------------------
  router.post(
    '/seed',
    asyncHandler(async (req, res) => {
      const uid = req.authUser!.workspaceOwnerId;
      const conn = await pool.getConnection();
      try {
        await conn.beginTransaction();

        const wo1Id = makeId('wo');
        const wo2Id = makeId('wo');
        const ven1Id = makeId('ven');
        const ven2Id = makeId('ven');
        const po1Id = makeId('po');
        const po2Id = makeId('po');

        await conn.query(
          `INSERT INTO workspaces (id, owner_id, company_name, company_address, currency_code, seeded)
           VALUES (?, ?, 'Apex Civil & Infra Projects Ltd.', 'Plot 42, Industrial Estate Phase II, Pune 411026', 'INR', 1)
           ON DUPLICATE KEY UPDATE seeded = 1`,
          [uid, uid],
        );

        await conn.query(
          `INSERT INTO work_orders (id, owner_id, work_order_no, work_order_date, po_number, po_date, title, client_name, contract_value, start_date, target_date, status, notes)
           VALUES
           (?, ?, 'WO-2026-101', '2026-08-25', 'PO-2026-4412', '2026-09-05', 'Substation Civil Foundation & Cable Trenching', 'State Power Transmission Corp.', 2850000, '2026-09-01', '2027-02-28', 'Active', 'Phase 1 foundation RCC work and perimeter drainage.'),
           (?, ?, 'WO-2026-108', '2026-10-10', 'PO-2026-4509', '2026-10-18', 'Municipal Water Pipeline Booster Pump House', 'Metro Water Supply Board', 1640000, '2026-10-15', '2027-01-30', 'Active', 'Structural steel truss and electromechanical bay.')`,
          [wo1Id, uid, wo2Id, uid],
        );

        await conn.query(
          `INSERT INTO vendors (id, owner_id, vendor_name, contact_person, phone, category, gst_or_tax_id, opening_balance)
           VALUES
           (?, ?, 'Shree Concrete & Aggregates Co.', 'Rajesh Kulkarni', '+91 98220 44112', 'Cement & Concrete', '27AABCS1429B1Z5', 45000),
           (?, ?, 'Vardhman Steel & Rebar Traders', 'Anil Deshmukh', '+91 98901 77234', 'Steel & Rebar', '27AAACV8821K1Z2', 0)`,
          [ven1Id, uid, ven2Id, uid],
        );

        await conn.query(
          `INSERT INTO inventory_items (id, owner_id, sku, name, category, unit, quantity, min_threshold, unit_cost, work_order_no, last_updated_date)
           VALUES
           (?, ?, 'CEM-OPC53', 'OPC 53 Grade Cement (50kg)', 'Cement & Concrete', 'Bags', 320, 150, 410, 'WO-2026-101', '2026-12-14'),
           (?, ?, 'STL-TMT16', 'Fe-500D TMT Rebar 16mm', 'Steel & Rebar', 'MT', 4.5, 6, 62500, 'WO-2026-101', '2026-12-15'),
           (?, ?, 'ELC-ARM4C', '4-Core Armoured Copper Cable 25sqmm', 'Electrical', 'Meters', 480, 200, 540, 'WO-2026-108', '2026-12-12')`,
          [makeId('inv'), uid, makeId('inv'), uid, makeId('inv'), uid],
        );

        await conn.query(
          `INSERT INTO purchase_orders (id, owner_id, work_order_id, work_order_no, po_number, po_date, po_amount, description, status)
           VALUES
           (?, ?, ?, 'WO-2026-101', 'PO-2026-4412', '2026-09-05', 1450000, 'Civil excavation, PCC bedding & transformer plinth', 'In Progress'),
           (?, ?, ?, 'WO-2026-108', 'PO-2026-4509', '2026-10-18', 920000, 'Booster pump foundation & suction manifold piping', 'Issued')`,
          [po1Id, uid, wo1Id, po2Id, uid, wo2Id],
        );

        await conn.query(
          `INSERT INTO earnest_money (id, owner_id, work_order_id, work_order_no, instrument_no, deposited_amount, deposit_date, withdrawn_amount, withdrawal_date, status, remarks)
           VALUES
           (?, ?, ?, 'WO-2026-101', 'EMD-BG-90412', 142500, '2026-08-20', 75000, '2026-11-30', 'Partially Withdrawn', '50% EMD released upon completion of foundation milestone.'),
           (?, ?, ?, 'WO-2026-108', 'EMD-DD-77310', 82000, '2026-10-02', 0, '', 'Held', 'Held against tender security deposit.')`,
          [makeId('emd'), uid, wo1Id, makeId('emd'), uid, wo2Id],
        );

        await conn.query(
          `INSERT INTO labour_payments (id, owner_id, work_order_id, work_order_no, worker_name, trade, payment_date, days_worked, daily_rate, deductions, total_amount, initial_paid, balance_paid_amount, balance_payment_date, balance_voucher_no, balance_payments, net_paid, balance_amount, payment_mode, voucher_no)
           VALUES
           (?, ?, ?, 'WO-2026-101', 'Mahesh Patil & Gang (6 Masons)', 'Mason', '2026-12-07', 0, 0, 0, 54600, 54600, 0, '', '', '[]', 54600, 0, 'Bank Transfer', 'LAB-VCH-089'),
           (?, ?, ?, 'WO-2026-108', 'Suresh Yadav', 'Welder', '2026-12-12', 0, 0, 0, 15000, 11000, 0, '', '', '[]', 11000, 4000, 'UPI', 'LAB-VCH-094')`,
          [makeId('lab'), uid, wo1Id, makeId('lab'), uid, wo2Id],
        );

        await conn.query(
          `INSERT INTO vendor_transactions (id, owner_id, vendor_id, vendor_name, work_order_no, tx_type, tx_date, amount, base_amount, gst_amount, reference_no, payment_mode, description)
           VALUES
           (?, ?, ?, 'Shree Concrete & Aggregates Co.', 'WO-2026-101', 'Purchase', '2026-11-18', 248000, 210169.49, 37830.51, 'INV-SC-8821', 'Credit', 'RMC M25 Grade Concrete 40 CuM + 200 Cement Bags'),
           (?, ?, ?, 'Shree Concrete & Aggregates Co.', 'WO-2026-101', 'Payment', '2026-12-05', 180000, 0, 0, 'UTR-991048271', 'NEFT', 'Part settlement against INV-SC-8821 & opening balance'),
           (?, ?, ?, 'Vardhman Steel & Rebar Traders', 'WO-2026-101', 'Purchase', '2026-11-26', 375000, 317796.61, 57203.39, 'INV-VS-3019', 'Credit', '6 MT Fe-500D TMT Rebar (12mm & 16mm)'),
           (?, ?, ?, 'Vardhman Steel & Rebar Traders', 'WO-2026-101', 'Payment', '2026-12-10', 200000, 0, 0, 'CHQ-550192', 'Cheque', 'First tranche payment against INV-VS-3019')`,
          [makeId('vtx'), uid, ven1Id, makeId('vtx'), uid, ven1Id, makeId('vtx'), uid, ven2Id, makeId('vtx'), uid, ven2Id],
        );

        await conn.query(
          `INSERT INTO project_expenses (id, owner_id, work_order_id, work_order_no, expense_date, category, title, paid_to, amount, payment_mode, status, voucher_no, remarks)
           VALUES
           (?, ?, ?, 'WO-2026-101', '2026-12-03', 'Equipment Rental', 'JCB Excavator & Dewatering Pump Hire (6 Days)', 'Sahyadri Earthmovers', 42500, 'Bank Transfer', 'Paid', 'EXP-2026-041', 'Foundation trench dewatering and backfilling.'),
           (?, ?, ?, 'WO-2026-108', '2026-12-09', 'Site Fuel & Transport', 'Diesel Generator Fuel & Material Cartage', 'Highway Fuel Station', 18750, 'UPI', 'Paid', 'EXP-2026-047', 'Site DG operation and pump flange delivery.')`,
          [makeId('exp'), uid, wo1Id, makeId('exp'), uid, wo2Id],
        );

        await conn.query(
          `INSERT INTO loans (id, owner_id, borrower_name, loan_amount, loan_date, custom_field_label, custom_field_value, paid_amount, paid_date, payment_mode, repayments, payment_details, status)
           VALUES
           (?, ?, 'Rameshwar Constructions (Sub-Contractor)', 120000, '2026-11-10', 'Site / Purpose', 'WO-2026-101 Shuttering Advance', 75000, '2026-12-06', 'Bank Transfer', ?, 'NEFT UTR-55190234 & UPI part settlements against bill.', 'Partially Paid'),
           (?, ?, 'Prakash Jadhav (Site Supervisor)', 35000, '2026-12-01', 'Repayment Terms', 'Monthly salary recovery (2 installments)', 0, '', 'Bank Transfer', '[]', 'Scheduled for recovery from Dec & Jan payroll.', 'Pending')`,
          [
            makeId('ln'),
            uid,
            JSON.stringify([
              { amount: 45000, paidDate: '2026-11-24', paymentMode: 'Bank Transfer' },
              { amount: 30000, paidDate: '2026-12-06', paymentMode: 'UPI' },
            ]),
            makeId('ln'),
            uid,
          ],
        );

        await conn.query(
          `INSERT INTO security_deposits (id, owner_id, work_order_id, work_order_no, po_id, po_number, circle_name, sub_division_name, commencement_date, completion_date, cb_no, cb_date, mb_page_no, total_bill_value, security_amount, status, remarks)
           VALUES
           (?, ?, ?, 'WO-2026-101', ?, 'PO-2026-4412', 'GEC-I', '33/11 KV Central Sub-Division', '2026-09-10', '2026-12-05', 'CB-1104/26', '2026-12-08', 'MB-14 / Pg 42-48', 1450000, 145000, 'Held', '10% Security Money retained against final substation feeder bill.'),
           (?, ?, ?, 'WO-2026-108', ?, 'PO-2026-4509', 'GEC-II', 'North Industrial Electrical Sub-Division', '2026-10-22', '2026-12-12', 'CB-1189/26', '2026-12-14', 'MB-19 / Pg 11-16', 920004, 92000, 'Held', '10% Security Money against HT line augmentation bill.')`,
          [makeId('sd'), uid, wo1Id, po1Id, makeId('sd'), uid, wo2Id, po2Id],
        );

        await conn.commit();
        res.json({ ok: true });
      } catch (err) {
        await conn.rollback();
        throw err;
      } finally {
        conn.release();
      }
    }),
  );

  // Return JSON 404 for unknown /api routes instead of falling through to SPA index.html
  router.use((_req, res) => {
    res.status(404).json({
      error: 'API endpoint not found. Please ensure the VPS backend server is rebuilt and restarted.',
    });
  });

  // Error handler for API routes
  router.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const status =
      typeof err === 'object' && err !== null && 'status' in err
        ? Number((err as { status?: unknown }).status) || 500
        : 500;
    const message = err instanceof Error ? err.message : 'Internal server error.';
    if (status >= 500) {
      console.error('[MariaDB API Error]', err);
    }
    res.status(status).json({ error: message });
  });

  return router;
}
