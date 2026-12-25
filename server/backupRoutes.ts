import type { NextFunction, Request, Response, Router } from 'express';
import type { Pool, PoolConnection, RowDataPacket } from 'mysql2/promise';
import type { AuthedRequest } from './auth.ts';
import { parseJsonArray } from './db.ts';
import {
  BLUEPRINT_LIMITS,
  DEFAULT_BILL_PROFILE,
  clampString,
  computeProjectBillLineItem,
  computeProjectBillTotals,
  deriveVendorPurchaseBreakdown,
  sanitizeProjectExpenseVendorAllocations,
  toNonNegNumber,
} from '../src/lib/validation.ts';
import { numberToIndianRupeesWords } from '../src/lib/format.ts';
import { coerceCircleName } from '../src/lib/sdReminder.ts';

function toNum(val: unknown): number {
  return toNonNegNumber(typeof val === 'string' || typeof val === 'number' ? val : 0);
}
import type {
  BackupSummaryCounts,
  ErpBackupPayload,
  FirmDocumentBackupFile,
  RestoreMode,
} from '../src/types/backup.ts';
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
  LoanRepaymentEntry,
  LoanStatus,
  PaymentMode,
  PettyCashEntry,
  PettyCashEntryType,
  ProjectBill,
  ProjectBillItem,
  ProjectExpense,
  ProjectExpensePaymentMode,
  PurchaseOrder,
  PurchaseOrderStatus,
  SecurityDeposit,
  SecurityDepositStatus,
  Vendor,
  VendorTransaction,
  VendorTxType,
  WorkOrder,
  WorkOrderStatus,
  WorkspaceProfile,
} from '../src/types/domain.ts';

const MAX_RECORDS_PER_TABLE = 25000;
const MAX_DOC_FILE_BYTES = 15 * 1024 * 1024; // 15 MB per uploaded document

function asyncHandler(
  fn: (req: AuthedRequest, res: Response, next: NextFunction) => Promise<void>,
) {
  return (req: Request, res: Response, next: NextFunction) => {
    void fn(req as AuthedRequest, res, next).catch(next);
  };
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

function coerceLoanPaymentMode(val: unknown): PaymentMode {
  return BLUEPRINT_LIMITS.Loan.paymentModes.includes(val as PaymentMode)
    ? (val as PaymentMode)
    : 'Bank Transfer';
}

function sanitizeId(raw: unknown, fallbackPrefix: string, index: number): string {
  const cleaned = clampString(String(raw ?? '').trim(), 128);
  if (!cleaned) {
    return `${fallbackPrefix}_restored_${Date.now()}_${index}`;
  }
  return cleaned;
}

function assertArray(val: unknown, label: string): Record<string, unknown>[] {
  if (val === undefined || val === null) return [];
  if (!Array.isArray(val)) {
    throw Object.assign(new Error(`Invalid backup format: "${label}" must be an array.`), {
      status: 400,
    });
  }
  if (val.length > MAX_RECORDS_PER_TABLE) {
    throw Object.assign(
      new Error(`Backup "${label}" exceeds maximum allowed ${MAX_RECORDS_PER_TABLE} records.`),
      { status: 400 },
    );
  }
  return val.map((item) =>
    typeof item === 'object' && item !== null ? (item as Record<string, unknown>) : {},
  );
}

const DATA_TABLES_WITH_ID = [
  'work_orders',
  'purchase_orders',
  'earnest_money',
  'security_deposits',
  'inventory_items',
  'labour_payments',
  'vendors',
  'vendor_transactions',
  'project_expenses',
  'petty_cash_entries',
  'gst_payments',
  'gst_tds_receipts',
  'income_tax_records',
  'labour_cess_records',
  'loans',
  'loan_expenses',
  'bank_accounts',
  'bank_transactions',
  'firm_documents',
  'invoices',
  'project_bills',
] as const;

async function ensureProjectBillsTableForBackup(pool: Pool | PoolConnection): Promise<void> {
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
  const extraCols: [string, string, string][] = [
    ['labour_payments', 'bank_account_id', "ALTER TABLE labour_payments ADD COLUMN bank_account_id VARCHAR(128) NOT NULL DEFAULT '' AFTER payment_mode"],
    ['labour_payments', 'bank_account_name', "ALTER TABLE labour_payments ADD COLUMN bank_account_name VARCHAR(160) NOT NULL DEFAULT '' AFTER bank_account_id"],
    ['vendor_transactions', 'bank_account_id', "ALTER TABLE vendor_transactions ADD COLUMN bank_account_id VARCHAR(128) NOT NULL DEFAULT '' AFTER payment_mode"],
    ['vendor_transactions', 'bank_account_name', "ALTER TABLE vendor_transactions ADD COLUMN bank_account_name VARCHAR(160) NOT NULL DEFAULT '' AFTER bank_account_id"],
    ['vendor_transactions', 'project_expense_id', "ALTER TABLE vendor_transactions ADD COLUMN project_expense_id VARCHAR(128) NOT NULL DEFAULT '' AFTER bank_account_name"],
    ['project_expenses', 'bank_account_id', "ALTER TABLE project_expenses ADD COLUMN bank_account_id VARCHAR(128) NOT NULL DEFAULT '' AFTER payment_mode"],
    ['project_expenses', 'bank_account_name', "ALTER TABLE project_expenses ADD COLUMN bank_account_name VARCHAR(160) NOT NULL DEFAULT '' AFTER bank_account_id"],
    ['project_expenses', 'loan_id', "ALTER TABLE project_expenses ADD COLUMN loan_id VARCHAR(128) NOT NULL DEFAULT '' AFTER bank_account_name"],
    ['project_expenses', 'borrower_name', "ALTER TABLE project_expenses ADD COLUMN borrower_name VARCHAR(120) NOT NULL DEFAULT '' AFTER loan_id"],
    ['project_expenses', 'vendor_allocations', 'ALTER TABLE project_expenses ADD COLUMN vendor_allocations LONGTEXT NULL AFTER borrower_name'],
    ['petty_cash_entries', 'loan_id', "ALTER TABLE petty_cash_entries ADD COLUMN loan_id VARCHAR(128) NOT NULL DEFAULT '' AFTER bank_account_name"],
    ['petty_cash_entries', 'borrower_name', "ALTER TABLE petty_cash_entries ADD COLUMN borrower_name VARCHAR(120) NOT NULL DEFAULT '' AFTER loan_id"],
    ['gst_payments', 'bank_account_id', "ALTER TABLE gst_payments ADD COLUMN bank_account_id VARCHAR(128) NOT NULL DEFAULT '' AFTER payment_mode"],
    ['gst_payments', 'bank_account_name', "ALTER TABLE gst_payments ADD COLUMN bank_account_name VARCHAR(160) NOT NULL DEFAULT '' AFTER bank_account_id"],
    ['loans', 'bank_account_id', "ALTER TABLE loans ADD COLUMN bank_account_id VARCHAR(128) NOT NULL DEFAULT '' AFTER payment_mode"],
    ['loans', 'bank_account_name', "ALTER TABLE loans ADD COLUMN bank_account_name VARCHAR(160) NOT NULL DEFAULT '' AFTER bank_account_id"],
    ['loan_expenses', 'bank_account_id', "ALTER TABLE loan_expenses ADD COLUMN bank_account_id VARCHAR(128) NOT NULL DEFAULT '' AFTER payment_mode"],
    ['loan_expenses', 'bank_account_name', "ALTER TABLE loan_expenses ADD COLUMN bank_account_name VARCHAR(160) NOT NULL DEFAULT '' AFTER bank_account_id"],
    ['loan_expenses', 'title', "ALTER TABLE loan_expenses ADD COLUMN title VARCHAR(160) NOT NULL DEFAULT '' AFTER expense_type"],
    ['loan_expenses', 'paid_to', "ALTER TABLE loan_expenses ADD COLUMN paid_to VARCHAR(120) NOT NULL DEFAULT '' AFTER title"],
    ['loan_expenses', 'project_expense_id', "ALTER TABLE loan_expenses ADD COLUMN project_expense_id VARCHAR(128) NOT NULL DEFAULT '' AFTER paid_to"],
    ['loan_expenses', 'vendor_id', "ALTER TABLE loan_expenses ADD COLUMN vendor_id VARCHAR(128) NOT NULL DEFAULT '' AFTER project_expense_id"],
    ['loan_expenses', 'vendor_name', "ALTER TABLE loan_expenses ADD COLUMN vendor_name VARCHAR(120) NOT NULL DEFAULT '' AFTER vendor_id"],
    ['loan_expenses', 'status', "ALTER TABLE loan_expenses ADD COLUMN status VARCHAR(16) NOT NULL DEFAULT 'Paid' AFTER vendor_name"],
    ['earnest_money', 'interest_rate', 'ALTER TABLE earnest_money ADD COLUMN interest_rate DECIMAL(5,2) NOT NULL DEFAULT 0.00 AFTER deposited_amount'],
    ['earnest_money', 'file_name', "ALTER TABLE earnest_money ADD COLUMN file_name VARCHAR(200) NOT NULL DEFAULT '' AFTER remarks"],
    ['earnest_money', 'file_type', "ALTER TABLE earnest_money ADD COLUMN file_type VARCHAR(100) NOT NULL DEFAULT '' AFTER file_name"],
    ['earnest_money', 'file_size', 'ALTER TABLE earnest_money ADD COLUMN file_size BIGINT NOT NULL DEFAULT 0 AFTER file_type'],
    ['earnest_money', 'has_cloud_file', 'ALTER TABLE earnest_money ADD COLUMN has_cloud_file TINYINT(1) NOT NULL DEFAULT 0 AFTER file_size'],
    ['earnest_money', 'chunk_count', 'ALTER TABLE earnest_money ADD COLUMN chunk_count INT NOT NULL DEFAULT 0 AFTER has_cloud_file'],
    ['work_orders', 'file_name', "ALTER TABLE work_orders ADD COLUMN file_name VARCHAR(200) NOT NULL DEFAULT '' AFTER notes"],
    ['work_orders', 'file_type', "ALTER TABLE work_orders ADD COLUMN file_type VARCHAR(100) NOT NULL DEFAULT '' AFTER file_name"],
    ['work_orders', 'file_size', 'ALTER TABLE work_orders ADD COLUMN file_size BIGINT NOT NULL DEFAULT 0 AFTER file_type'],
    ['work_orders', 'has_cloud_file', 'ALTER TABLE work_orders ADD COLUMN has_cloud_file TINYINT(1) NOT NULL DEFAULT 0 AFTER file_size'],
    ['work_orders', 'chunk_count', 'ALTER TABLE work_orders ADD COLUMN chunk_count INT NOT NULL DEFAULT 0 AFTER has_cloud_file'],
    ['invoices', 'gst_hold_status', "ALTER TABLE invoices ADD COLUMN gst_hold_status VARCHAR(16) NOT NULL DEFAULT 'None' AFTER status"],
    ['invoices', 'gst_hold_amount', 'ALTER TABLE invoices ADD COLUMN gst_hold_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00 AFTER gst_hold_status'],
    ['invoices', 'gst_released_date', "ALTER TABLE invoices ADD COLUMN gst_released_date VARCHAR(10) NOT NULL DEFAULT '' AFTER gst_hold_amount"],
    ['invoices', 'gst_released_bank_account_id', "ALTER TABLE invoices ADD COLUMN gst_released_bank_account_id VARCHAR(128) NOT NULL DEFAULT '' AFTER gst_released_date"],
    ['invoices', 'gst_released_bank_name', "ALTER TABLE invoices ADD COLUMN gst_released_bank_name VARCHAR(160) NOT NULL DEFAULT '' AFTER gst_released_bank_account_id"],
    ['bank_transactions', 'operator_ids', 'ALTER TABLE bank_transactions ADD COLUMN operator_ids LONGTEXT NULL AFTER balance_after'],
    ['bank_transactions', 'operator_names', 'ALTER TABLE bank_transactions ADD COLUMN operator_names LONGTEXT NULL AFTER operator_ids'],
    ['workspaces', 'custom_loan_client_names', 'ALTER TABLE workspaces ADD COLUMN custom_loan_client_names LONGTEXT NULL'],
    ['petty_cash_entries', 'operator_id', "ALTER TABLE petty_cash_entries ADD COLUMN operator_id VARCHAR(128) NOT NULL DEFAULT ''"],
    ['petty_cash_entries', 'operator_name', "ALTER TABLE petty_cash_entries ADD COLUMN operator_name VARCHAR(120) NOT NULL DEFAULT ''"],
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
  for (const [tbl, col, ddl] of extraCols) {
    const [rows] = await pool.query<RowDataPacket[]>(`SHOW COLUMNS FROM ${tbl} LIKE ?`, [col]);
    if (rows.length === 0) {
      await pool.query(ddl);
    }
  }
}

async function assertNoForeignIdConflict(
  conn: PoolConnection,
  tableName: (typeof DATA_TABLES_WITH_ID)[number],
  ids: string[],
  uid: string,
): Promise<void> {
  if (ids.length === 0) return;
  const CHUNK = 500;
  for (let i = 0; i < ids.length; i += CHUNK) {
    const slice = ids.slice(i, i + CHUNK);
    const placeholders = slice.map(() => '?').join(', ');
    const [rows] = await conn.query<RowDataPacket[]>(
      `SELECT id FROM ${tableName} WHERE id IN (${placeholders}) AND owner_id <> ? LIMIT 1`,
      [...slice, uid],
    );
    if (rows.length > 0) {
      throw Object.assign(
        new Error(`Restore blocked: record ID "${String(rows[0].id)}" belongs to another account.`),
        { status: 403 },
      );
    }
  }
}

export function registerBackupRoutes(router: Router, pool: Pool): void {
  router.get(
    '/backup/export',
    asyncHandler(async (req, res) => {
      const uid = req.authUser!.workspaceOwnerId;

      await ensureProjectBillsTableForBackup(pool);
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
        [docFileRows],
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
        pool.query<RowDataPacket[]>(
          'SELECT doc_id, file_name, file_type, file_size, file_data FROM firm_document_files WHERE owner_id = ?',
          [uid],
        ),
      ]);

      const workspace: WorkspaceProfile | null = wsRows[0]
        ? {
            id: String(wsRows[0].id),
            ownerId: String(wsRows[0].owner_id),
            companyName: String(wsRows[0].company_name ?? 'Shiv Enterprise ERP'),
            companyAddress: String(wsRows[0].company_address ?? ''),
            currencyCode: (wsRows[0].currency_code as CurrencyCode) ?? 'INR',
            seeded: Boolean(wsRows[0].seeded),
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
      }));

      const labourPayments: LabourPayment[] = labourRows.map((d) => {
        const balancePayments: BalancePaymentEntry[] = parseJsonArray<Record<string, unknown>>(
          d.balance_payments,
        ).map((item) => ({
          amount: Number(item.amount ?? 0),
          paymentDate: String(item.paymentDate ?? ''),
          voucherNo: String(item.voucherNo ?? ''),
          ...(item.paymentMode ? { paymentMode: coercePaymentMode(item.paymentMode) } : {}),
          ...(item.bankAccountId ? { bankAccountId: String(item.bankAccountId) } : {}),
          ...(item.bankAccountName ? { bankAccountName: String(item.bankAccountName) } : {}),
        }));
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
        status: d.status === 'Unpaid' ? 'Unpaid' : 'Paid',
        voucherNo: String(d.voucher_no ?? ''),
        remarks: String(d.remarks ?? ''),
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
        operatorIds: parseJsonArray<string>(d.operator_ids),
        operatorNames: parseJsonArray<string>(d.operator_names),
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
        operatorIds: parseJsonArray<string>(d.operator_ids),
        operatorNames: parseJsonArray<string>(d.operator_names),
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
        operatorIds: parseJsonArray<string>(d.operator_ids),
        operatorNames: parseJsonArray<string>(d.operator_names),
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
        operatorIds: parseJsonArray<string>(d.operator_ids),
        operatorNames: parseJsonArray<string>(d.operator_names),
      }));

      const loans: Loan[] = loanRows.map((d) => {
        const repayments: LoanRepaymentEntry[] = parseJsonArray<Record<string, unknown>>(
          d.repayments,
        ).map((r) => ({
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
          operatorIds: parseJsonArray<string>(d.operator_ids),
          operatorNames: parseJsonArray<string>(d.operator_names),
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
        operatorIds: parseJsonArray<string>(d.operator_ids),
        operatorNames: parseJsonArray<string>(d.operator_names),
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

      const firmDocumentFiles: FirmDocumentBackupFile[] = docFileRows.map((d) => {
        const rawData = d.file_data;
        const buf = Buffer.isBuffer(rawData) ? rawData : Buffer.from(rawData ?? '');
        return {
          docId: String(d.doc_id),
          fileName: String(d.file_name ?? ''),
          fileType: String(d.file_type ?? 'application/octet-stream'),
          fileSize: Number(d.file_size ?? buf.length),
          base64Data: buf.toString('base64'),
        };
      });

      const payload: ErpBackupPayload = {
        format: 'shiv-erp-backup',
        version: 1,
        exportedAt: new Date().toISOString(),
        sourceBackend: 'mariadb',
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
        bankTransactions,
        firmDocuments,
        invoices,
        projectBills,
        firmDocumentFiles,
      };

      res.setHeader('Cache-Control', 'no-store');
      res.json(payload);
    }),
  );

  router.post(
    '/backup/restore',
    asyncHandler(async (req, res) => {
      const uid = req.authUser!.workspaceOwnerId;
      const modeRaw = req.body?.mode;
      const mode: RestoreMode =
        modeRaw === 'merge' || modeRaw === 'replace' ? modeRaw : ('' as RestoreMode);
      if (!mode) {
        res.status(400).json({ error: 'Invalid restore mode. Choose "merge" or "replace".' });
        return;
      }

      const rawBackup = req.body?.backup as Record<string, unknown> | undefined;
      if (
        !rawBackup ||
        typeof rawBackup !== 'object' ||
        rawBackup.format !== 'shiv-erp-backup' ||
        Number(rawBackup.version) !== 1
      ) {
        res.status(400).json({
          error: 'Unrecognized backup file. Please upload a valid Shiv Enterprise ERP (.json) backup.',
        });
        return;
      }

      const rawWorkspace =
        typeof rawBackup.workspace === 'object' && rawBackup.workspace !== null
          ? (rawBackup.workspace as Record<string, unknown>)
          : null;
      const workOrders = assertArray(rawBackup.workOrders, 'workOrders');
      const purchaseOrders = assertArray(rawBackup.purchaseOrders, 'purchaseOrders');
      const earnestMoney = assertArray(rawBackup.earnestMoney, 'earnestMoney');
      const securityDeposits = assertArray(rawBackup.securityDeposits, 'securityDeposits');
      const inventoryItems = assertArray(rawBackup.inventoryItems, 'inventoryItems');
      const labourPayments = assertArray(rawBackup.labourPayments, 'labourPayments');
      const vendors = assertArray(rawBackup.vendors, 'vendors');
      const vendorTransactions = assertArray(rawBackup.vendorTransactions, 'vendorTransactions');
      const projectExpenses = assertArray(rawBackup.projectExpenses, 'projectExpenses');
      const pettyCashEntries = Array.isArray(rawBackup.pettyCashEntries)
        ? assertArray(rawBackup.pettyCashEntries, 'pettyCashEntries')
        : [];
      const gstPayments = assertArray(rawBackup.gstPayments, 'gstPayments');
      const gstTdsReceipts = Array.isArray(rawBackup.gstTdsReceipts)
        ? assertArray(rawBackup.gstTdsReceipts, 'gstTdsReceipts')
        : [];
      const incomeTaxRecords = Array.isArray(rawBackup.incomeTaxRecords)
        ? assertArray(rawBackup.incomeTaxRecords, 'incomeTaxRecords')
        : [];
      const labourCessRecords = Array.isArray(rawBackup.labourCessRecords)
        ? assertArray(rawBackup.labourCessRecords, 'labourCessRecords')
        : [];
      const loans = assertArray(rawBackup.loans, 'loans');
      const loanExpenses = Array.isArray(rawBackup.loanExpenses)
        ? assertArray(rawBackup.loanExpenses, 'loanExpenses')
        : [];
      const bankAccounts = Array.isArray(rawBackup.bankAccounts)
        ? assertArray(rawBackup.bankAccounts, 'bankAccounts')
        : [];
      const bankTransactions = Array.isArray(rawBackup.bankTransactions)
        ? assertArray(rawBackup.bankTransactions, 'bankTransactions')
        : [];
      const firmDocuments = assertArray(rawBackup.firmDocuments, 'firmDocuments');
      const invoices = assertArray(rawBackup.invoices, 'invoices');
      const projectBills = Array.isArray(rawBackup.projectBills)
        ? assertArray(rawBackup.projectBills, 'projectBills')
        : [];
      const firmDocumentFiles = assertArray(rawBackup.firmDocumentFiles, 'firmDocumentFiles');

      await ensureProjectBillsTableForBackup(pool);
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
      const conn = await pool.getConnection();
      try {
        await conn.beginTransaction();

        if (mode === 'replace') {
          await conn.query('DELETE FROM workspaces WHERE owner_id = ?', [uid]);
          await conn.query('DELETE FROM firm_document_files WHERE owner_id = ?', [uid]);
          for (const tableName of DATA_TABLES_WITH_ID) {
            await conn.query(`DELETE FROM ${tableName} WHERE owner_id = ?`, [uid]);
          }
        } else {
          const tableIdMap: Record<(typeof DATA_TABLES_WITH_ID)[number], string[]> = {
            work_orders: workOrders.map((r, i) => sanitizeId(r.id, 'wo', i)),
            purchase_orders: purchaseOrders.map((r, i) => sanitizeId(r.id, 'po', i)),
            earnest_money: earnestMoney.map((r, i) => sanitizeId(r.id, 'emd', i)),
            security_deposits: securityDeposits.map((r, i) => sanitizeId(r.id, 'sd', i)),
            inventory_items: inventoryItems.map((r, i) => sanitizeId(r.id, 'inv', i)),
            labour_payments: labourPayments.map((r, i) => sanitizeId(r.id, 'lab', i)),
            vendors: vendors.map((r, i) => sanitizeId(r.id, 'ven', i)),
            vendor_transactions: vendorTransactions.map((r, i) => sanitizeId(r.id, 'vtx', i)),
            project_expenses: projectExpenses.map((r, i) => sanitizeId(r.id, 'exp', i)),
            petty_cash_entries: pettyCashEntries.map((r, i) => sanitizeId(r.id, 'pc', i)),
            gst_payments: gstPayments.map((r, i) => sanitizeId(r.id, 'gst', i)),
            gst_tds_receipts: gstTdsReceipts.map((r, i) => sanitizeId(r.id, 'gtds', i)),
            income_tax_records: incomeTaxRecords.map((r, i) => sanitizeId(r.id, 'itr', i)),
            labour_cess_records: labourCessRecords.map((r, i) => sanitizeId(r.id, 'lcr', i)),
            loans: loans.map((r, i) => sanitizeId(r.id, 'ln', i)),
            loan_expenses: loanExpenses.map((r, i) => sanitizeId(r.id, 'lnx', i)),
            bank_accounts: bankAccounts.map((r, i) => sanitizeId(r.id, 'bnk', i)),
            bank_transactions: bankTransactions.map((r, i) => sanitizeId(r.id, 'btx', i)),
            firm_documents: firmDocuments.map((r, i) => sanitizeId(r.id, 'doc', i)),
            invoices: invoices.map((r, i) => sanitizeId(r.id, 'invoice', i)),
            project_bills: projectBills.map((r, i) => sanitizeId(r.id, 'bill', i)),
          };
          for (const tableName of DATA_TABLES_WITH_ID) {
            await assertNoForeignIdConflict(conn, tableName, tableIdMap[tableName], uid);
          }

          const docIds = firmDocumentFiles
            .map((f) => clampString(String(f.docId ?? '').trim(), 128))
            .filter(Boolean);
          if (docIds.length > 0) {
            const placeholders = docIds.map(() => '?').join(', ');
            const [conflicts] = await conn.query<RowDataPacket[]>(
              `SELECT doc_id FROM firm_document_files WHERE doc_id IN (${placeholders}) AND owner_id <> ? LIMIT 1`,
              [...docIds, uid],
            );
            if (conflicts.length > 0) {
              throw Object.assign(
                new Error(
                  `Restore blocked: document file "${String(conflicts[0].doc_id)}" belongs to another account.`,
                ),
                { status: 403 },
              );
            }
          }
        }

        if (rawWorkspace) {
          const currencyRaw = String(rawWorkspace.currencyCode ?? 'INR');
          const currency = (
            BLUEPRINT_LIMITS.WorkspaceProfile.currencyCodes as readonly string[]
          ).includes(currencyRaw)
            ? currencyRaw
            : 'INR';
          await conn.query(
            `INSERT INTO workspaces (id, owner_id, company_name, company_address, currency_code, seeded)
             VALUES (?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE
               owner_id = VALUES(owner_id),
               company_name = VALUES(company_name),
               company_address = VALUES(company_address),
               currency_code = VALUES(currency_code),
               seeded = VALUES(seeded)`,
            [
              uid,
              uid,
              clampString(
                String(rawWorkspace.companyName ?? 'Shiv Enterprise ERP'),
                BLUEPRINT_LIMITS.WorkspaceProfile.companyName.maxLength,
              ),
              clampString(
                String(rawWorkspace.companyAddress ?? ''),
                BLUEPRINT_LIMITS.WorkspaceProfile.companyAddress.maxLength,
              ),
              currency,
              rawWorkspace.seeded ? 1 : 0,
            ],
          );
        }

        for (let i = 0; i < workOrders.length; i++) {
          const d = workOrders[i];
          const statusRaw = String(d.status ?? 'Active');
          const status = (BLUEPRINT_LIMITS.WorkOrder.statuses as readonly string[]).includes(
            statusRaw,
          )
            ? statusRaw
            : 'Active';
          await conn.query(
            `INSERT INTO work_orders (id, owner_id, work_order_no, work_order_date, po_number, po_date, title, client_name, contract_value, start_date, target_date, status, notes, file_name, file_type, file_size, has_cloud_file, chunk_count)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE
               work_order_no = VALUES(work_order_no),
               work_order_date = VALUES(work_order_date),
               po_number = VALUES(po_number),
               po_date = VALUES(po_date),
               title = VALUES(title),
               client_name = VALUES(client_name),
               contract_value = VALUES(contract_value),
               start_date = VALUES(start_date),
               target_date = VALUES(target_date),
               status = VALUES(status),
               notes = VALUES(notes),
               file_name = VALUES(file_name),
               file_type = VALUES(file_type),
               file_size = VALUES(file_size),
               has_cloud_file = VALUES(has_cloud_file),
               chunk_count = VALUES(chunk_count)`,
            [
              sanitizeId(d.id, 'wo', i),
              uid,
              clampString(String(d.workOrderNo ?? ''), BLUEPRINT_LIMITS.WorkOrder.workOrderNo.maxLength),
              clampString(String(d.workOrderDate ?? ''), 10),
              clampString(String(d.poNumber ?? ''), BLUEPRINT_LIMITS.WorkOrder.poNumber.maxLength),
              clampString(String(d.poDate ?? ''), 10),
              clampString(String(d.title ?? ''), BLUEPRINT_LIMITS.WorkOrder.title.maxLength),
              clampString(String(d.clientName ?? ''), BLUEPRINT_LIMITS.WorkOrder.clientName.maxLength),
              toNum(d.contractValue),
              clampString(String(d.startDate ?? ''), 10),
              clampString(String(d.targetDate ?? ''), 10),
              status,
              clampString(String(d.notes ?? ''), BLUEPRINT_LIMITS.WorkOrder.notes.maxLength),
              clampString(String(d.fileName ?? ''), BLUEPRINT_LIMITS.FirmDocument.fileName.maxLength),
              clampString(String(d.fileType ?? ''), BLUEPRINT_LIMITS.FirmDocument.fileType.maxLength),
              Math.max(0, Math.round(toNum(d.fileSize))),
              d.hasCloudFile ? 1 : 0,
              Math.max(0, Math.round(toNum(d.chunkCount))),
            ],
          );
        }

        for (let i = 0; i < purchaseOrders.length; i++) {
          const d = purchaseOrders[i];
          const statusRaw = String(d.status ?? 'Issued');
          const status = (BLUEPRINT_LIMITS.PurchaseOrder.statuses as readonly string[]).includes(
            statusRaw,
          )
            ? statusRaw
            : 'Issued';
          await conn.query(
            `INSERT INTO purchase_orders (id, owner_id, work_order_id, work_order_no, po_number, po_date, po_amount, description, status)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE
               work_order_id = VALUES(work_order_id),
               work_order_no = VALUES(work_order_no),
               po_number = VALUES(po_number),
               po_date = VALUES(po_date),
               po_amount = VALUES(po_amount),
               description = VALUES(description),
               status = VALUES(status)`,
            [
              sanitizeId(d.id, 'po', i),
              uid,
              clampString(String(d.workOrderId ?? ''), 128),
              clampString(String(d.workOrderNo ?? ''), BLUEPRINT_LIMITS.WorkOrder.workOrderNo.maxLength),
              clampString(String(d.poNumber ?? ''), BLUEPRINT_LIMITS.PurchaseOrder.poNumber.maxLength),
              clampString(String(d.poDate ?? ''), 10),
              toNum(d.poAmount),
              clampString(String(d.description ?? ''), BLUEPRINT_LIMITS.PurchaseOrder.description.maxLength),
              status,
            ],
          );
        }

        for (let i = 0; i < earnestMoney.length; i++) {
          const d = earnestMoney[i];
          const statusRaw = String(d.status ?? 'Held');
          const status = (BLUEPRINT_LIMITS.EarnestMoney.statuses as readonly string[]).includes(
            statusRaw,
          )
            ? statusRaw
            : 'Held';
          await conn.query(
            `INSERT INTO earnest_money (id, owner_id, work_order_id, work_order_no, instrument_no, deposited_amount, interest_rate, deposit_date, withdrawn_amount, withdrawal_date, status, remarks, file_name, file_type, file_size, has_cloud_file, chunk_count)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE
               work_order_id = VALUES(work_order_id),
               work_order_no = VALUES(work_order_no),
               instrument_no = VALUES(instrument_no),
               deposited_amount = VALUES(deposited_amount),
               interest_rate = VALUES(interest_rate),
               deposit_date = VALUES(deposit_date),
               withdrawn_amount = VALUES(withdrawn_amount),
               withdrawal_date = VALUES(withdrawal_date),
               status = VALUES(status),
               remarks = VALUES(remarks),
               file_name = VALUES(file_name),
               file_type = VALUES(file_type),
               file_size = VALUES(file_size),
               has_cloud_file = VALUES(has_cloud_file),
               chunk_count = VALUES(chunk_count)`,
            [
              sanitizeId(d.id, 'emd', i),
              uid,
              clampString(String(d.workOrderId ?? ''), 128),
              clampString(String(d.workOrderNo ?? ''), 64),
              clampString(String(d.instrumentNo ?? ''), BLUEPRINT_LIMITS.EarnestMoney.instrumentNo.maxLength),
              toNum(d.depositedAmount),
              Math.min(100, Math.round(toNum(d.interestRate ?? 0) * 100) / 100),
              clampString(String(d.depositDate ?? ''), 10),
              toNum(d.withdrawnAmount),
              clampString(String(d.withdrawalDate ?? ''), 10),
              status,
              clampString(String(d.remarks ?? ''), BLUEPRINT_LIMITS.EarnestMoney.remarks.maxLength),
              clampString(String(d.fileName ?? ''), BLUEPRINT_LIMITS.FirmDocument.fileName.maxLength),
              clampString(String(d.fileType ?? ''), BLUEPRINT_LIMITS.FirmDocument.fileType.maxLength),
              toNum(d.fileSize ?? 0),
              d.hasCloudFile ? 1 : 0,
              Math.max(0, Math.trunc(toNum(d.chunkCount ?? 0))),
            ],
          );
        }

        for (let i = 0; i < securityDeposits.length; i++) {
          const d = securityDeposits[i];
          const statusRaw = String(d.status ?? 'Held');
          const status = (BLUEPRINT_LIMITS.SecurityDeposit.statuses as readonly string[]).includes(
            statusRaw,
          )
            ? statusRaw
            : 'Held';
          await conn.query(
            `INSERT INTO security_deposits (id, owner_id, work_order_id, work_order_no, po_id, po_number, circle_name, sub_division_name, commencement_date, completion_date, cb_no, cb_date, mb_page_no, total_bill_value, security_amount, status, remarks)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE
               work_order_id = VALUES(work_order_id),
               work_order_no = VALUES(work_order_no),
               po_id = VALUES(po_id),
               po_number = VALUES(po_number),
               circle_name = VALUES(circle_name),
               sub_division_name = VALUES(sub_division_name),
               commencement_date = VALUES(commencement_date),
               completion_date = VALUES(completion_date),
               cb_no = VALUES(cb_no),
               cb_date = VALUES(cb_date),
               mb_page_no = VALUES(mb_page_no),
               total_bill_value = VALUES(total_bill_value),
               security_amount = VALUES(security_amount),
               status = VALUES(status),
               remarks = VALUES(remarks)`,
            [
              sanitizeId(d.id, 'sd', i),
              uid,
              clampString(String(d.workOrderId ?? ''), 128),
              clampString(String(d.workOrderNo ?? ''), 64),
              clampString(String(d.poId ?? ''), 128),
              clampString(String(d.poNumber ?? ''), 64),
              coerceCircleName(d.circleName),
              clampString(String(d.subDivisionName ?? ''), BLUEPRINT_LIMITS.SecurityDeposit.subDivisionName.maxLength),
              clampString(String(d.commencementDate ?? ''), 10),
              clampString(String(d.completionDate ?? ''), 10),
              clampString(String(d.cbNo ?? ''), BLUEPRINT_LIMITS.SecurityDeposit.cbNo.maxLength),
              clampString(String(d.cbDate ?? ''), 10),
              clampString(String(d.mbPageNo ?? ''), BLUEPRINT_LIMITS.SecurityDeposit.mbPageNo.maxLength),
              toNum(d.totalBillValue),
              toNum(d.securityAmount),
              status,
              clampString(String(d.remarks ?? ''), BLUEPRINT_LIMITS.SecurityDeposit.remarks.maxLength),
            ],
          );
        }

        for (let i = 0; i < inventoryItems.length; i++) {
          const d = inventoryItems[i];
          await conn.query(
            `INSERT INTO inventory_items (id, owner_id, sku, name, category, unit, quantity, min_threshold, unit_cost, work_order_no, last_updated_date)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE
               sku = VALUES(sku),
               name = VALUES(name),
               category = VALUES(category),
               unit = VALUES(unit),
               quantity = VALUES(quantity),
               min_threshold = VALUES(min_threshold),
               unit_cost = VALUES(unit_cost),
               work_order_no = VALUES(work_order_no),
               last_updated_date = VALUES(last_updated_date)`,
            [
              sanitizeId(d.id, 'inv', i),
              uid,
              clampString(String(d.sku ?? ''), BLUEPRINT_LIMITS.InventoryItem.sku.maxLength),
              clampString(String(d.name ?? ''), BLUEPRINT_LIMITS.InventoryItem.name.maxLength),
              clampString(String(d.category ?? ''), BLUEPRINT_LIMITS.InventoryItem.category.maxLength),
              clampString(String(d.unit ?? ''), BLUEPRINT_LIMITS.InventoryItem.unit.maxLength),
              toNum(d.quantity),
              toNum(d.minThreshold),
              toNum(d.unitCost),
              clampString(String(d.workOrderNo ?? ''), 64),
              clampString(String(d.lastUpdatedDate ?? ''), 10),
            ],
          );
        }

        for (let i = 0; i < labourPayments.length; i++) {
          const d = labourPayments[i];
          const balancePayments = Array.isArray(d.balancePayments)
            ? d.balancePayments.slice(0, BLUEPRINT_LIMITS.LabourPayment.maxBalancePayments).map((bp) => {
                const entry = typeof bp === 'object' && bp !== null ? (bp as Record<string, unknown>) : {};
                const bankId = clampString(String(entry.bankAccountId ?? ''), 128);
                return {
                  amount: toNum(entry.amount),
                  paymentDate: clampString(String(entry.paymentDate ?? ''), 10),
                  voucherNo: clampString(
                    String(entry.voucherNo ?? ''),
                    BLUEPRINT_LIMITS.LabourPayment.balanceVoucherNo.maxLength,
                  ),
                  ...(entry.paymentMode ? { paymentMode: coercePaymentMode(entry.paymentMode) } : {}),
                  ...(bankId
                    ? {
                        bankAccountId: bankId,
                        bankAccountName: clampString(String(entry.bankAccountName ?? ''), 160),
                      }
                    : {}),
                };
              })
            : [];
          const lpBankId = clampString(String(d.bankAccountId ?? ''), 128);
          const lpBankName = lpBankId ? clampString(String(d.bankAccountName ?? ''), 160) : '';
          await conn.query(
            `INSERT INTO labour_payments (id, owner_id, work_order_id, work_order_no, worker_name, trade, payment_date, days_worked, daily_rate, deductions, total_amount, initial_paid, balance_paid_amount, balance_payment_date, balance_voucher_no, balance_payments, net_paid, balance_amount, payment_mode, bank_account_id, bank_account_name, voucher_no)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE
               work_order_id = VALUES(work_order_id),
               work_order_no = VALUES(work_order_no),
               worker_name = VALUES(worker_name),
               trade = VALUES(trade),
               payment_date = VALUES(payment_date),
               days_worked = VALUES(days_worked),
               daily_rate = VALUES(daily_rate),
               deductions = VALUES(deductions),
               total_amount = VALUES(total_amount),
               initial_paid = VALUES(initial_paid),
               balance_paid_amount = VALUES(balance_paid_amount),
               balance_payment_date = VALUES(balance_payment_date),
               balance_voucher_no = VALUES(balance_voucher_no),
               balance_payments = VALUES(balance_payments),
               net_paid = VALUES(net_paid),
               balance_amount = VALUES(balance_amount),
               payment_mode = VALUES(payment_mode),
               bank_account_id = VALUES(bank_account_id),
               bank_account_name = VALUES(bank_account_name),
               voucher_no = VALUES(voucher_no)`,
            [
              sanitizeId(d.id, 'lab', i),
              uid,
              clampString(String(d.workOrderId ?? ''), 128),
              clampString(String(d.workOrderNo ?? ''), 64),
              clampString(String(d.workerName ?? ''), BLUEPRINT_LIMITS.LabourPayment.workerName.maxLength),
              clampString(String(d.trade ?? ''), BLUEPRINT_LIMITS.LabourPayment.trade.maxLength),
              clampString(String(d.paymentDate ?? ''), 10),
              toNum(d.daysWorked),
              toNum(d.dailyRate),
              toNum(d.deductions),
              toNum(d.totalAmount),
              toNum(d.initialPaid),
              toNum(d.balancePaidAmount),
              clampString(String(d.balancePaymentDate ?? ''), 10),
              clampString(
                String(d.balanceVoucherNo ?? ''),
                BLUEPRINT_LIMITS.LabourPayment.balanceVoucherNo.maxLength,
              ),
              JSON.stringify(balancePayments),
              toNum(d.netPaid),
              toNum(d.balanceAmount),
              coercePaymentMode(d.paymentMode),
              lpBankId,
              lpBankName,
              clampString(String(d.voucherNo ?? ''), BLUEPRINT_LIMITS.LabourPayment.voucherNo.maxLength),
            ],
          );
        }

        for (let i = 0; i < vendors.length; i++) {
          const d = vendors[i];
          await conn.query(
            `INSERT INTO vendors (id, owner_id, vendor_name, contact_person, phone, category, gst_or_tax_id, opening_balance)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE
               vendor_name = VALUES(vendor_name),
               contact_person = VALUES(contact_person),
               phone = VALUES(phone),
               category = VALUES(category),
               gst_or_tax_id = VALUES(gst_or_tax_id),
               opening_balance = VALUES(opening_balance)`,
            [
              sanitizeId(d.id, 'ven', i),
              uid,
              clampString(String(d.vendorName ?? ''), BLUEPRINT_LIMITS.Vendor.vendorName.maxLength),
              clampString(String(d.contactPerson ?? ''), BLUEPRINT_LIMITS.Vendor.contactPerson.maxLength),
              clampString(String(d.phone ?? ''), BLUEPRINT_LIMITS.Vendor.phone.maxLength),
              clampString(String(d.category ?? ''), BLUEPRINT_LIMITS.Vendor.category.maxLength),
              clampString(String(d.gstOrTaxId ?? ''), BLUEPRINT_LIMITS.Vendor.gstOrTaxId.maxLength),
              toNum(d.openingBalance),
            ],
          );
        }

        for (let i = 0; i < vendorTransactions.length; i++) {
          const d = vendorTransactions[i];
          const txType: VendorTxType = d.txType === 'Payment' ? 'Payment' : 'Purchase';
          const breakdown = deriveVendorPurchaseBreakdown({
            txType,
            amount: toNum(d.amount),
            baseAmount: d.baseAmount !== undefined ? toNum(d.baseAmount) : undefined,
            gstAmount: d.gstAmount !== undefined ? toNum(d.gstAmount) : undefined,
          });
          const vtxBankId = txType === 'Payment' ? clampString(String(d.bankAccountId ?? ''), 128) : '';
          const vtxBankName = vtxBankId ? clampString(String(d.bankAccountName ?? ''), 160) : '';
          const vtxProjectExpenseId = clampString(
            String(d.projectExpenseId ?? ''),
            BLUEPRINT_LIMITS.VendorTransaction.projectExpenseId.maxLength,
          );
          await conn.query(
            `INSERT INTO vendor_transactions (id, owner_id, vendor_id, vendor_name, work_order_no, tx_type, tx_date, amount, base_amount, gst_amount, reference_no, payment_mode, bank_account_id, bank_account_name, project_expense_id, description)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE
               vendor_id = VALUES(vendor_id),
               vendor_name = VALUES(vendor_name),
               work_order_no = VALUES(work_order_no),
               tx_type = VALUES(tx_type),
               tx_date = VALUES(tx_date),
               amount = VALUES(amount),
               base_amount = VALUES(base_amount),
               gst_amount = VALUES(gst_amount),
               reference_no = VALUES(reference_no),
               payment_mode = VALUES(payment_mode),
               bank_account_id = VALUES(bank_account_id),
               bank_account_name = VALUES(bank_account_name),
               project_expense_id = VALUES(project_expense_id),
               description = VALUES(description)`,
            [
              sanitizeId(d.id, 'vtx', i),
              uid,
              clampString(String(d.vendorId ?? ''), 128),
              clampString(String(d.vendorName ?? ''), 120),
              clampString(String(d.workOrderNo ?? ''), 64),
              txType,
              clampString(String(d.txDate ?? ''), 10),
              breakdown.totalAmount,
              breakdown.baseAmount,
              breakdown.gstAmount,
              clampString(String(d.referenceNo ?? ''), BLUEPRINT_LIMITS.VendorTransaction.referenceNo.maxLength),
              clampString(String(d.paymentMode ?? 'Credit'), 32),
              vtxBankId,
              vtxBankName,
              vtxProjectExpenseId,
              clampString(String(d.description ?? ''), BLUEPRINT_LIMITS.VendorTransaction.description.maxLength),
            ],
          );
        }

        for (let i = 0; i < projectExpenses.length; i++) {
          const d = projectExpenses[i];
          const expBankId = clampString(String(d.bankAccountId ?? ''), 128);
          const expBankName = expBankId ? clampString(String(d.bankAccountName ?? ''), 160) : '';
          const expLoanId = clampString(String(d.loanId ?? ''), BLUEPRINT_LIMITS.ProjectExpense.loanId.maxLength);
          const expBorrowerName = expLoanId
            ? clampString(String(d.borrowerName ?? ''), BLUEPRINT_LIMITS.ProjectExpense.borrowerName.maxLength)
            : '';
          const expVendorAllocations = sanitizeProjectExpenseVendorAllocations(d.vendorAllocations);
          await conn.query(
            `INSERT INTO project_expenses (id, owner_id, work_order_id, work_order_no, expense_date, category, title, paid_to, amount, payment_mode, bank_account_id, bank_account_name, loan_id, borrower_name, vendor_allocations, status, voucher_no, remarks)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE
               work_order_id = VALUES(work_order_id),
               work_order_no = VALUES(work_order_no),
               expense_date = VALUES(expense_date),
               category = VALUES(category),
               title = VALUES(title),
               paid_to = VALUES(paid_to),
               amount = VALUES(amount),
               payment_mode = VALUES(payment_mode),
               bank_account_id = VALUES(bank_account_id),
               bank_account_name = VALUES(bank_account_name),
               loan_id = VALUES(loan_id),
               borrower_name = VALUES(borrower_name),
               vendor_allocations = VALUES(vendor_allocations),
               status = VALUES(status),
               voucher_no = VALUES(voucher_no),
               remarks = VALUES(remarks)`,
            [
              sanitizeId(d.id, 'exp', i),
              uid,
              clampString(String(d.workOrderId ?? ''), 128),
              clampString(String(d.workOrderNo ?? ''), 64),
              clampString(String(d.expenseDate ?? ''), 10),
              clampString(String(d.category ?? ''), BLUEPRINT_LIMITS.ProjectExpense.category.maxLength),
              clampString(String(d.title ?? ''), BLUEPRINT_LIMITS.ProjectExpense.title.maxLength),
              clampString(String(d.paidTo ?? ''), BLUEPRINT_LIMITS.ProjectExpense.paidTo.maxLength),
              toNum(d.amount),
              coerceProjectExpensePaymentMode(d.paymentMode),
              expBankId,
              expBankName,
              expLoanId,
              expBorrowerName,
              JSON.stringify(expVendorAllocations),
              d.status === 'Unpaid' ? 'Unpaid' : 'Paid',
              clampString(String(d.voucherNo ?? ''), BLUEPRINT_LIMITS.ProjectExpense.voucherNo.maxLength),
              clampString(String(d.remarks ?? ''), BLUEPRINT_LIMITS.ProjectExpense.remarks.maxLength),
            ],
          );
        }

        for (let i = 0; i < pettyCashEntries.length; i++) {
          const d = pettyCashEntries[i];
          const pcType: PettyCashEntryType = d.entryType === 'Cash In' ? 'Cash In' : 'Cash Out';
          const pcBankId = clampString(String(d.bankAccountId ?? ''), 128);
          const pcBankName = pcBankId ? clampString(String(d.bankAccountName ?? ''), 160) : '';
          const pcLoanId = clampString(
            String(d.loanId ?? ''),
            BLUEPRINT_LIMITS.PettyCashEntry.loanId.maxLength,
          );
          const pcBorrowerName = pcLoanId
            ? clampString(String(d.borrowerName ?? ''), BLUEPRINT_LIMITS.PettyCashEntry.borrowerName.maxLength)
            : '';
          const pcOperatorId = clampString(
            String(d.operatorId ?? ''),
            BLUEPRINT_LIMITS.PettyCashEntry.operatorId.maxLength,
          );
          const pcOperatorName = clampString(
            String(d.operatorName ?? ''),
            BLUEPRINT_LIMITS.PettyCashEntry.operatorName.maxLength,
          );
          const pcOpIds = Array.isArray(d.operatorIds)
            ? d.operatorIds.map((v) => String(v ?? '').trim()).filter(Boolean)
            : [];
          const pcOpNames = Array.isArray(d.operatorNames)
            ? d.operatorNames.map((v) => String(v ?? '').trim()).filter(Boolean)
            : [];
          await conn.query(
            `INSERT INTO petty_cash_entries (id, owner_id, entry_date, entry_type, category, title, party_name, amount, voucher_no, bank_account_id, bank_account_name, loan_id, borrower_name, operator_id, operator_name, operator_ids, operator_names, remarks)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE
               entry_date = VALUES(entry_date),
               entry_type = VALUES(entry_type),
               category = VALUES(category),
               title = VALUES(title),
               party_name = VALUES(party_name),
               amount = VALUES(amount),
               voucher_no = VALUES(voucher_no),
               bank_account_id = VALUES(bank_account_id),
               bank_account_name = VALUES(bank_account_name),
               loan_id = VALUES(loan_id),
               borrower_name = VALUES(borrower_name),
               operator_id = VALUES(operator_id),
               operator_name = VALUES(operator_name),
               operator_ids = VALUES(operator_ids),
               operator_names = VALUES(operator_names),
               remarks = VALUES(remarks)`,
            [
              sanitizeId(d.id, 'pc', i),
              uid,
              clampString(String(d.entryDate ?? ''), 10),
              pcType,
              clampString(String(d.category ?? ''), BLUEPRINT_LIMITS.PettyCashEntry.category.maxLength),
              clampString(String(d.title ?? ''), BLUEPRINT_LIMITS.PettyCashEntry.title.maxLength),
              clampString(String(d.partyName ?? ''), BLUEPRINT_LIMITS.PettyCashEntry.partyName.maxLength),
              toNum(d.amount),
              clampString(String(d.voucherNo ?? ''), BLUEPRINT_LIMITS.PettyCashEntry.voucherNo.maxLength),
              pcBankId,
              pcBankName,
              pcLoanId,
              pcBorrowerName,
              pcOperatorId,
              pcOperatorName,
              JSON.stringify(pcOpIds),
              JSON.stringify(pcOpNames),
              clampString(String(d.remarks ?? ''), BLUEPRINT_LIMITS.PettyCashEntry.remarks.maxLength),
            ],
          );
        }

        for (let i = 0; i < gstPayments.length; i++) {
          const d = gstPayments[i];
          const gstBankId = clampString(String(d.bankAccountId ?? ''), 128);
          const gstBankName = gstBankId ? clampString(String(d.bankAccountName ?? ''), 160) : '';
          await conn.query(
            `INSERT INTO gst_payments (id, owner_id, work_order_id, work_order_no, payment_date, amount, payment_mode, bank_account_id, bank_account_name, challan_no, remarks)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE
               work_order_id = VALUES(work_order_id),
               work_order_no = VALUES(work_order_no),
               payment_date = VALUES(payment_date),
               amount = VALUES(amount),
               payment_mode = VALUES(payment_mode),
               bank_account_id = VALUES(bank_account_id),
               bank_account_name = VALUES(bank_account_name),
               challan_no = VALUES(challan_no),
               remarks = VALUES(remarks)`,
            [
              sanitizeId(d.id, 'gst', i),
              uid,
              clampString(String(d.workOrderId ?? ''), 128),
              clampString(String(d.workOrderNo ?? ''), 64),
              clampString(String(d.paymentDate ?? ''), 10),
              toNum(d.amount),
              coercePaymentMode(d.paymentMode),
              gstBankId,
              gstBankName,
              clampString(String(d.challanNo ?? ''), BLUEPRINT_LIMITS.GstPayment.challanNo.maxLength),
              clampString(String(d.remarks ?? ''), BLUEPRINT_LIMITS.GstPayment.remarks.maxLength),
            ],
          );
        }

        for (let i = 0; i < gstTdsReceipts.length; i++) {
          const d = gstTdsReceipts[i];
          const cgstTds = toNum(d.cgstTdsAmount);
          const sgstTds = toNum(d.sgstTdsAmount);
          const totalTds = Math.round((cgstTds + sgstTds) * 100) / 100 || toNum(d.amount);
          const gtdsOpIds = Array.isArray(d.operatorIds)
            ? d.operatorIds.map((v) => String(v ?? '').trim()).filter(Boolean)
            : [];
          const gtdsOpNames = Array.isArray(d.operatorNames)
            ? d.operatorNames.map((v) => String(v ?? '').trim()).filter(Boolean)
            : [];
          await conn.query(
            `INSERT INTO gst_tds_receipts
             (id, owner_id, work_order_id, work_order_no, invoice_id, invoice_no, received_date, cgst_tds_amount, sgst_tds_amount, amount, portal_reference_no, remarks, operator_ids, operator_names)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE
               work_order_id = VALUES(work_order_id),
               work_order_no = VALUES(work_order_no),
               invoice_id = VALUES(invoice_id),
               invoice_no = VALUES(invoice_no),
               received_date = VALUES(received_date),
               cgst_tds_amount = VALUES(cgst_tds_amount),
               sgst_tds_amount = VALUES(sgst_tds_amount),
               amount = VALUES(amount),
               portal_reference_no = VALUES(portal_reference_no),
               remarks = VALUES(remarks),
               operator_ids = VALUES(operator_ids),
               operator_names = VALUES(operator_names)`,
            [
              sanitizeId(d.id, 'gtds', i),
              uid,
              clampString(String(d.workOrderId ?? ''), 128),
              clampString(String(d.workOrderNo ?? ''), BLUEPRINT_LIMITS.GstTdsReceipt.workOrderNo.maxLength),
              clampString(String(d.invoiceId ?? ''), 128),
              clampString(String(d.invoiceNo ?? ''), BLUEPRINT_LIMITS.GstTdsReceipt.invoiceNo.maxLength),
              clampString(String(d.receivedDate ?? ''), 10),
              cgstTds,
              sgstTds,
              totalTds,
              clampString(String(d.portalReferenceNo ?? ''), BLUEPRINT_LIMITS.GstTdsReceipt.portalReferenceNo.maxLength),
              clampString(String(d.remarks ?? ''), BLUEPRINT_LIMITS.GstTdsReceipt.remarks.maxLength),
              JSON.stringify(gtdsOpIds),
              JSON.stringify(gtdsOpNames),
            ],
          );
        }

        for (let i = 0; i < incomeTaxRecords.length; i++) {
          const d = incomeTaxRecords[i];
          const recordType: IncomeTaxRecordType = (
            BLUEPRINT_LIMITS.IncomeTaxRecord.recordTypes as readonly string[]
          ).includes(String(d.recordType ?? ''))
            ? (d.recordType as IncomeTaxRecordType)
            : 'TDS Deducted (Invoice)';
          const itBankId =
            recordType === 'TDS Deducted (Invoice)' ? '' : clampString(String(d.bankAccountId ?? ''), 128);
          const itBankName = itBankId ? clampString(String(d.bankAccountName ?? ''), 160) : '';
          const itOpIds = Array.isArray(d.operatorIds)
            ? d.operatorIds.map((v) => String(v ?? '').trim()).filter(Boolean)
            : [];
          const itOpNames = Array.isArray(d.operatorNames)
            ? d.operatorNames.map((v) => String(v ?? '').trim()).filter(Boolean)
            : [];
          await conn.query(
            `INSERT INTO income_tax_records
             (id, owner_id, work_order_id, work_order_no, record_date, record_type, financial_year, challan_or_cert_no, pan_or_tan, taxable_value, amount, payment_mode, bank_account_id, bank_account_name, remarks, operator_ids, operator_names)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE
               work_order_id = VALUES(work_order_id),
               work_order_no = VALUES(work_order_no),
               record_date = VALUES(record_date),
               record_type = VALUES(record_type),
               financial_year = VALUES(financial_year),
               challan_or_cert_no = VALUES(challan_or_cert_no),
               pan_or_tan = VALUES(pan_or_tan),
               taxable_value = VALUES(taxable_value),
               amount = VALUES(amount),
               payment_mode = VALUES(payment_mode),
               bank_account_id = VALUES(bank_account_id),
               bank_account_name = VALUES(bank_account_name),
               remarks = VALUES(remarks),
               operator_ids = VALUES(operator_ids),
               operator_names = VALUES(operator_names)`,
            [
              sanitizeId(d.id, 'itr', i),
              uid,
              clampString(String(d.workOrderId ?? ''), 128),
              clampString(String(d.workOrderNo ?? ''), BLUEPRINT_LIMITS.IncomeTaxRecord.workOrderNo.maxLength),
              clampString(String(d.recordDate ?? ''), 10),
              recordType,
              clampString(String(d.financialYear ?? ''), BLUEPRINT_LIMITS.IncomeTaxRecord.financialYear.maxLength),
              clampString(String(d.challanOrCertNo ?? ''), BLUEPRINT_LIMITS.IncomeTaxRecord.challanOrCertNo.maxLength) || `IT-${i + 1}`,
              clampString(String(d.panOrTan ?? '').toUpperCase(), BLUEPRINT_LIMITS.IncomeTaxRecord.panOrTan.maxLength),
              toNum(d.taxableValue),
              toNum(d.amount),
              coercePaymentMode(d.paymentMode),
              itBankId,
              itBankName,
              clampString(String(d.remarks ?? ''), BLUEPRINT_LIMITS.IncomeTaxRecord.remarks.maxLength),
              JSON.stringify(itOpIds),
              JSON.stringify(itOpNames),
            ],
          );
        }

        for (let i = 0; i < labourCessRecords.length; i++) {
          const d = labourCessRecords[i];
          const recordType: LabourCessRecordType = (
            BLUEPRINT_LIMITS.LabourCessRecord.recordTypes as readonly string[]
          ).includes(String(d.recordType ?? ''))
            ? (d.recordType as LabourCessRecordType)
            : 'Cess Deducted (Invoice)';
          const lcBankId =
            recordType === 'Cess Deducted (Invoice)' ? '' : clampString(String(d.bankAccountId ?? ''), 128);
          const lcBankName = lcBankId ? clampString(String(d.bankAccountName ?? ''), 160) : '';
          const lcOpIds = Array.isArray(d.operatorIds)
            ? d.operatorIds.map((v) => String(v ?? '').trim()).filter(Boolean)
            : [];
          const lcOpNames = Array.isArray(d.operatorNames)
            ? d.operatorNames.map((v) => String(v ?? '').trim()).filter(Boolean)
            : [];
          await conn.query(
            `INSERT INTO labour_cess_records
             (id, owner_id, work_order_id, work_order_no, record_date, record_type, financial_year, challan_or_ref_no, department_name, gross_bill_value, amount, payment_mode, bank_account_id, bank_account_name, remarks, operator_ids, operator_names)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE
               work_order_id = VALUES(work_order_id),
               work_order_no = VALUES(work_order_no),
               record_date = VALUES(record_date),
               record_type = VALUES(record_type),
               financial_year = VALUES(financial_year),
               challan_or_ref_no = VALUES(challan_or_ref_no),
               department_name = VALUES(department_name),
               gross_bill_value = VALUES(gross_bill_value),
               amount = VALUES(amount),
               payment_mode = VALUES(payment_mode),
               bank_account_id = VALUES(bank_account_id),
               bank_account_name = VALUES(bank_account_name),
               remarks = VALUES(remarks),
               operator_ids = VALUES(operator_ids),
               operator_names = VALUES(operator_names)`,
            [
              sanitizeId(d.id, 'lcr', i),
              uid,
              clampString(String(d.workOrderId ?? ''), 128),
              clampString(String(d.workOrderNo ?? ''), BLUEPRINT_LIMITS.LabourCessRecord.workOrderNo.maxLength),
              clampString(String(d.recordDate ?? ''), 10),
              recordType,
              clampString(String(d.financialYear ?? ''), BLUEPRINT_LIMITS.LabourCessRecord.financialYear.maxLength),
              clampString(String(d.challanOrRefNo ?? ''), BLUEPRINT_LIMITS.LabourCessRecord.challanOrRefNo.maxLength) || `LC-${i + 1}`,
              clampString(String(d.departmentName ?? ''), BLUEPRINT_LIMITS.LabourCessRecord.departmentName.maxLength),
              toNum(d.grossBillValue),
              toNum(d.amount),
              coercePaymentMode(d.paymentMode),
              lcBankId,
              lcBankName,
              clampString(String(d.remarks ?? ''), BLUEPRINT_LIMITS.LabourCessRecord.remarks.maxLength),
              JSON.stringify(lcOpIds),
              JSON.stringify(lcOpNames),
            ],
          );
        }

        for (let i = 0; i < loans.length; i++) {
          const d = loans[i];
          const repayments = Array.isArray(d.repayments)
            ? d.repayments.slice(0, BLUEPRINT_LIMITS.Loan.maxRepayments).map((rep) => {
                const r = typeof rep === 'object' && rep !== null ? (rep as Record<string, unknown>) : {};
                const rBankId = clampString(String(r.bankAccountId ?? ''), 128);
                return {
                  amount: toNum(r.amount),
                  paidDate: clampString(String(r.paidDate ?? ''), 10),
                  paymentMode: coerceLoanPaymentMode(r.paymentMode),
                  ...(rBankId
                    ? {
                        bankAccountId: rBankId,
                        bankAccountName: clampString(String(r.bankAccountName ?? ''), 160),
                      }
                    : {}),
                };
              })
            : [];
          const statusRaw = String(d.status ?? 'Pending');
          const status = (BLUEPRINT_LIMITS.Loan.statuses as readonly string[]).includes(statusRaw)
            ? statusRaw
            : 'Pending';
          const loanBankId = clampString(String(d.bankAccountId ?? ''), 128);
          const loanBankName = loanBankId
            ? clampString(String(d.bankAccountName ?? ''), 160)
            : '';
          const loanOpIds = Array.isArray(d.operatorIds)
            ? d.operatorIds.map((v) => String(v ?? '').trim()).filter(Boolean)
            : [];
          const loanOpNames = Array.isArray(d.operatorNames)
            ? d.operatorNames.map((v) => String(v ?? '').trim()).filter(Boolean)
            : [];
          await conn.query(
            `INSERT INTO loans (id, owner_id, borrower_name, loan_amount, loan_date, custom_field_label, custom_field_value, paid_amount, paid_date, payment_mode, bank_account_id, bank_account_name, repayments, payment_details, status, operator_ids, operator_names)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE
               borrower_name = VALUES(borrower_name),
               loan_amount = VALUES(loan_amount),
               loan_date = VALUES(loan_date),
               custom_field_label = VALUES(custom_field_label),
               custom_field_value = VALUES(custom_field_value),
               paid_amount = VALUES(paid_amount),
               paid_date = VALUES(paid_date),
               payment_mode = VALUES(payment_mode),
               bank_account_id = VALUES(bank_account_id),
               bank_account_name = VALUES(bank_account_name),
               repayments = VALUES(repayments),
               payment_details = VALUES(payment_details),
               status = VALUES(status),
               operator_ids = VALUES(operator_ids),
               operator_names = VALUES(operator_names)`,
            [
              sanitizeId(d.id, 'ln', i),
              uid,
              clampString(String(d.borrowerName ?? ''), BLUEPRINT_LIMITS.Loan.borrowerName.maxLength),
              toNum(d.loanAmount),
              clampString(String(d.loanDate ?? ''), 10),
              clampString(String(d.customFieldLabel ?? ''), BLUEPRINT_LIMITS.Loan.customFieldLabel.maxLength),
              clampString(String(d.customFieldValue ?? ''), BLUEPRINT_LIMITS.Loan.customFieldValue.maxLength),
              toNum(d.paidAmount),
              clampString(String(d.paidDate ?? ''), 10),
              coerceLoanPaymentMode(d.paymentMode),
              loanBankId,
              loanBankName,
              JSON.stringify(repayments),
              clampString(String(d.paymentDetails ?? ''), BLUEPRINT_LIMITS.Loan.paymentDetails.maxLength),
              status,
              JSON.stringify(loanOpIds),
              JSON.stringify(loanOpNames),
            ],
          );
        }

        for (let i = 0; i < loanExpenses.length; i++) {
          const d = loanExpenses[i];
          const expType: LoanExpenseType = (
            BLUEPRINT_LIMITS.LoanExpense.expenseTypes as readonly string[]
          ).includes(String(d.expenseType ?? ''))
            ? (d.expenseType as LoanExpenseType)
            : 'Misc Exp';
          const leBankId = clampString(String(d.bankAccountId ?? ''), 128);
          const leBankName = leBankId ? clampString(String(d.bankAccountName ?? ''), 160) : '';
          const leVendorId = clampString(String(d.vendorId ?? ''), BLUEPRINT_LIMITS.LoanExpense.vendorId.maxLength);
          const leVendorName = leVendorId
            ? clampString(String(d.vendorName ?? ''), BLUEPRINT_LIMITS.LoanExpense.vendorName.maxLength)
            : '';
          const leStatus = String(d.status ?? '') === 'Unpaid' ? 'Unpaid' : 'Paid';
          await conn.query(
            `INSERT INTO loan_expenses (id, owner_id, loan_id, borrower_name, work_order_id, work_order_no, client_name, expense_date, expense_type, title, paid_to, project_expense_id, vendor_id, vendor_name, status, amount, payment_mode, bank_account_id, bank_account_name, remarks)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE
               loan_id = VALUES(loan_id),
               borrower_name = VALUES(borrower_name),
               work_order_id = VALUES(work_order_id),
               work_order_no = VALUES(work_order_no),
               client_name = VALUES(client_name),
               expense_date = VALUES(expense_date),
               expense_type = VALUES(expense_type),
               title = VALUES(title),
               paid_to = VALUES(paid_to),
               project_expense_id = VALUES(project_expense_id),
               vendor_id = VALUES(vendor_id),
               vendor_name = VALUES(vendor_name),
               status = VALUES(status),
               amount = VALUES(amount),
               payment_mode = VALUES(payment_mode),
               bank_account_id = VALUES(bank_account_id),
               bank_account_name = VALUES(bank_account_name),
               remarks = VALUES(remarks)`,
            [
              sanitizeId(d.id, 'lnx', i),
              uid,
              clampString(String(d.loanId ?? ''), 128),
              clampString(String(d.borrowerName ?? ''), BLUEPRINT_LIMITS.LoanExpense.borrowerName.maxLength),
              clampString(String(d.workOrderId ?? ''), 128),
              clampString(String(d.workOrderNo ?? ''), BLUEPRINT_LIMITS.LoanExpense.workOrderNo.maxLength),
              clampString(String(d.clientName ?? ''), BLUEPRINT_LIMITS.LoanExpense.clientName.maxLength),
              clampString(String(d.expenseDate ?? ''), 10),
              expType,
              clampString(String(d.title ?? ''), BLUEPRINT_LIMITS.LoanExpense.title.maxLength),
              clampString(String(d.paidTo ?? ''), BLUEPRINT_LIMITS.LoanExpense.paidTo.maxLength),
              clampString(String(d.projectExpenseId ?? ''), BLUEPRINT_LIMITS.LoanExpense.projectExpenseId.maxLength),
              leVendorId,
              leVendorName,
              leStatus,
              toNum(d.amount),
              coerceLoanPaymentMode(d.paymentMode),
              leBankId,
              leBankName,
              clampString(String(d.remarks ?? ''), BLUEPRINT_LIMITS.LoanExpense.remarks.maxLength),
            ],
          );
        }

        for (let i = 0; i < bankAccounts.length; i++) {
          const d = bankAccounts[i];
          const accountType: BankAccountType = (
            BLUEPRINT_LIMITS.BankAccount.accountTypes as readonly string[]
          ).includes(String(d.accountType ?? ''))
            ? (String(d.accountType) as BankAccountType)
            : 'Current';
          const status: BankAccountStatus = (
            BLUEPRINT_LIMITS.BankAccount.statuses as readonly string[]
          ).includes(String(d.status ?? ''))
            ? (String(d.status) as BankAccountStatus)
            : 'Active';
          await conn.query(
            `INSERT INTO bank_accounts (id, owner_id, bank_name, account_holder_name, account_number, ifsc_code, branch_name, account_type, opening_balance, upi_id, status, remarks)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE
               bank_name = VALUES(bank_name), account_holder_name = VALUES(account_holder_name),
               account_number = VALUES(account_number), ifsc_code = VALUES(ifsc_code),
               branch_name = VALUES(branch_name), account_type = VALUES(account_type),
               opening_balance = VALUES(opening_balance), upi_id = VALUES(upi_id),
               status = VALUES(status), remarks = VALUES(remarks)`,
            [
              sanitizeId(d.id, 'bnk', i),
              uid,
              clampString(String(d.bankName ?? ''), BLUEPRINT_LIMITS.BankAccount.bankName.maxLength),
              clampString(String(d.accountHolderName ?? ''), BLUEPRINT_LIMITS.BankAccount.accountHolderName.maxLength),
              clampString(String(d.accountNumber ?? ''), BLUEPRINT_LIMITS.BankAccount.accountNumber.maxLength),
              clampString(String(d.ifscCode ?? '').toUpperCase(), BLUEPRINT_LIMITS.BankAccount.ifscCode.maxLength),
              clampString(String(d.branchName ?? ''), BLUEPRINT_LIMITS.BankAccount.branchName.maxLength),
              accountType,
              Math.max(0, toNum(d.openingBalance)),
              clampString(String(d.upiId ?? ''), BLUEPRINT_LIMITS.BankAccount.upiId.maxLength),
              status,
              clampString(String(d.remarks ?? ''), BLUEPRINT_LIMITS.BankAccount.remarks.maxLength),
            ],
          );
        }

        for (let i = 0; i < bankTransactions.length; i++) {
          const d = bankTransactions[i];
          const txType: BankTxType = d.txType === 'Debit' ? 'Debit' : 'Credit';
          const paymentMode: PaymentMode = (
            BLUEPRINT_LIMITS.BankTransaction.paymentModes as readonly string[]
          ).includes(String(d.paymentMode ?? ''))
            ? (String(d.paymentMode) as PaymentMode)
            : 'Bank Transfer';
          const opIds = Array.isArray(d.operatorIds)
            ? d.operatorIds.map((v) => String(v ?? '').trim()).filter(Boolean).slice(0, BLUEPRINT_LIMITS.BankTransaction.maxOperators)
            : [];
          const opNames = Array.isArray(d.operatorNames)
            ? d.operatorNames
                .map((v) => clampString(String(v ?? ''), BLUEPRINT_LIMITS.BankTransaction.operatorNameMaxLength))
                .filter(Boolean)
                .slice(0, BLUEPRINT_LIMITS.BankTransaction.maxOperators)
            : [];
          await conn.query(
            `INSERT INTO bank_transactions (id, owner_id, bank_account_id, bank_account_name, tx_date, tx_type, amount, payment_mode, reference_no, description, balance_after, operator_ids, operator_names)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE
               bank_account_id = VALUES(bank_account_id),
               bank_account_name = VALUES(bank_account_name),
               tx_date = VALUES(tx_date),
               tx_type = VALUES(tx_type),
               amount = VALUES(amount),
               payment_mode = VALUES(payment_mode),
               reference_no = VALUES(reference_no),
               description = VALUES(description),
               balance_after = VALUES(balance_after),
               operator_ids = VALUES(operator_ids),
               operator_names = VALUES(operator_names)`,
            [
              sanitizeId(d.id, 'btx', i),
              uid,
              clampString(String(d.bankAccountId ?? ''), BLUEPRINT_LIMITS.id.maxLength),
              clampString(
                String(d.bankAccountName ?? 'Bank Account'),
                BLUEPRINT_LIMITS.BankTransaction.bankAccountName.maxLength,
              ),
              clampString(String(d.txDate ?? ''), 10),
              txType,
              Math.max(0.01, toNum(d.amount)),
              paymentMode,
              clampString(
                String(d.referenceNo ?? ''),
                BLUEPRINT_LIMITS.BankTransaction.referenceNo.maxLength,
              ),
              clampString(
                String(d.description ?? ''),
                BLUEPRINT_LIMITS.BankTransaction.description.maxLength,
              ),
              toNum(d.balanceAfter),
              JSON.stringify(opIds),
              JSON.stringify(opNames),
            ],
          );
        }

        const fileDocIds = new Set(
          firmDocumentFiles.map((f) => clampString(String(f.docId ?? '').trim(), 128)).filter(Boolean),
        );

        for (let i = 0; i < firmDocuments.length; i++) {
          const d = firmDocuments[i];
          const id = sanitizeId(d.id, 'doc', i);
          const hasBinary = fileDocIds.has(id);
          await conn.query(
            `INSERT INTO firm_documents (id, owner_id, document_type, document_title, document_number, issuing_authority, issue_date, expiry_date, file_name, file_type, file_size, has_local_file, has_cloud_file, chunk_count, remarks)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE
               document_type = VALUES(document_type),
               document_title = VALUES(document_title),
               document_number = VALUES(document_number),
               issuing_authority = VALUES(issuing_authority),
               issue_date = VALUES(issue_date),
               expiry_date = VALUES(expiry_date),
               file_name = VALUES(file_name),
               file_type = VALUES(file_type),
               file_size = VALUES(file_size),
               has_local_file = VALUES(has_local_file),
               has_cloud_file = VALUES(has_cloud_file),
               chunk_count = VALUES(chunk_count),
               remarks = VALUES(remarks)`,
            [
              id,
              uid,
              clampString(String(d.documentType ?? ''), BLUEPRINT_LIMITS.FirmDocument.documentType.maxLength),
              clampString(String(d.documentTitle ?? ''), BLUEPRINT_LIMITS.FirmDocument.documentTitle.maxLength),
              clampString(String(d.documentNumber ?? ''), BLUEPRINT_LIMITS.FirmDocument.documentNumber.maxLength),
              clampString(
                String(d.issuingAuthority ?? ''),
                BLUEPRINT_LIMITS.FirmDocument.issuingAuthority.maxLength,
              ),
              clampString(String(d.issueDate ?? ''), 10),
              clampString(String(d.expiryDate ?? ''), 10),
              clampString(String(d.fileName ?? ''), BLUEPRINT_LIMITS.FirmDocument.fileName.maxLength),
              clampString(String(d.fileType ?? 'application/pdf'), BLUEPRINT_LIMITS.FirmDocument.fileType.maxLength),
              toNum(d.fileSize),
              hasBinary ? 1 : d.hasLocalFile ? 1 : 0,
              hasBinary ? 1 : d.hasCloudFile ? 1 : 0,
              hasBinary ? 1 : Number(d.chunkCount ?? 0),
              clampString(String(d.remarks ?? ''), BLUEPRINT_LIMITS.FirmDocument.remarks.maxLength),
            ],
          );
        }

        let restoredFilesCount = 0;
        for (let i = 0; i < firmDocumentFiles.length; i++) {
          const f = firmDocumentFiles[i];
          const docId = clampString(String(f.docId ?? '').trim(), 128);
          const base64Data = String(f.base64Data ?? '').trim();
          if (!docId || !base64Data) continue;
          if (!/^[A-Za-z0-9+/=\s]+$/.test(base64Data)) {
            throw Object.assign(new Error(`Invalid file encoding for document "${docId}".`), {
              status: 400,
            });
          }
          const buffer = Buffer.from(base64Data, 'base64');
          if (buffer.length === 0) continue;
          if (buffer.length > MAX_DOC_FILE_BYTES) {
            throw Object.assign(
              new Error(`Document file "${docId}" exceeds the 15 MB per-file limit.`),
              { status: 400 },
            );
          }

          await conn.query(
            `INSERT INTO firm_document_files (doc_id, owner_id, file_name, file_type, file_size, file_data)
             VALUES (?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE
               file_name = VALUES(file_name),
               file_type = VALUES(file_type),
               file_size = VALUES(file_size),
               file_data = VALUES(file_data)`,
            [
              docId,
              uid,
              clampString(String(f.fileName ?? 'document.bin'), 255),
              clampString(String(f.fileType ?? 'application/octet-stream'), 120),
              buffer.length,
              buffer,
            ],
          );
          restoredFilesCount++;
        }

        for (let i = 0; i < invoices.length; i++) {
          const d = invoices[i];
          const items = Array.isArray(d.items)
            ? d.items.slice(0, BLUEPRINT_LIMITS.Invoice.maxItems).map((rawItem) => {
                const it = typeof rawItem === 'object' && rawItem !== null ? (rawItem as Record<string, unknown>) : {};
                return {
                  description: clampString(String(it.description ?? ''), BLUEPRINT_LIMITS.Invoice.itemDescription.maxLength),
                  sac: clampString(String(it.sac ?? ''), BLUEPRINT_LIMITS.Invoice.itemSac.maxLength),
                  taxableAmount: toNum(it.taxableAmount),
                  cgstRate: toNum(it.cgstRate),
                  cgstAmount: toNum(it.cgstAmount),
                  sgstRate: toNum(it.sgstRate),
                  sgstAmount: toNum(it.sgstAmount),
                  lineTotal: toNum(it.lineTotal),
                };
              })
            : [];
          const statusRaw = String(d.status ?? 'Draft');
          const status = (BLUEPRINT_LIMITS.Invoice.statuses as readonly string[]).includes(statusRaw)
            ? statusRaw
            : 'Draft';

          const rawHold = String(d.gstHoldStatus ?? 'None');
          const gstHoldStatus =
            rawHold === 'Held' || rawHold === 'Released' ? rawHold : 'None';
          const gstHoldAmount = toNum(d.gstHoldAmount);
          const gstReleasedDate = clampString(String(d.gstReleasedDate ?? ''), 10);
          const gstReleasedBankAccountId = clampString(String(d.gstReleasedBankAccountId ?? ''), 128);
          const gstReleasedBankName = gstReleasedBankAccountId
            ? clampString(String(d.gstReleasedBankName ?? ''), 160)
            : '';

          await conn.query(
            `INSERT INTO invoices (
               id, owner_id, work_order_id, work_order_no, invoice_no, invoice_date,
               supplier_name, supplier_address, supplier_gstin, supplier_pan, supplier_state, supplier_state_code, supplier_contact,
               billed_to_name, billed_to_address, billed_to_gstin, billed_to_pan,
               buyers_order_no, buyers_order_date, mb_no, page_no, receipt_voucher_no, receipt_voucher_date,
               date_of_completion, po_no, po_date, items,
               total_taxable_amount, total_cgst_amount, total_sgst_amount, total_invoice_value, rounded_off_total, amount_in_words,
               bank_name, bank_account_no, bank_ifsc, jurisdiction_note, certification_note, status,
               gst_hold_status, gst_hold_amount, gst_released_date, gst_released_bank_account_id, gst_released_bank_name
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE
               work_order_id = VALUES(work_order_id),
               work_order_no = VALUES(work_order_no),
               invoice_no = VALUES(invoice_no),
               invoice_date = VALUES(invoice_date),
               supplier_name = VALUES(supplier_name),
               supplier_address = VALUES(supplier_address),
               supplier_gstin = VALUES(supplier_gstin),
               supplier_pan = VALUES(supplier_pan),
               supplier_state = VALUES(supplier_state),
               supplier_state_code = VALUES(supplier_state_code),
               supplier_contact = VALUES(supplier_contact),
               billed_to_name = VALUES(billed_to_name),
               billed_to_address = VALUES(billed_to_address),
               billed_to_gstin = VALUES(billed_to_gstin),
               billed_to_pan = VALUES(billed_to_pan),
               buyers_order_no = VALUES(buyers_order_no),
               buyers_order_date = VALUES(buyers_order_date),
               mb_no = VALUES(mb_no),
               page_no = VALUES(page_no),
               receipt_voucher_no = VALUES(receipt_voucher_no),
               receipt_voucher_date = VALUES(receipt_voucher_date),
               date_of_completion = VALUES(date_of_completion),
               po_no = VALUES(po_no),
               po_date = VALUES(po_date),
               items = VALUES(items),
               total_taxable_amount = VALUES(total_taxable_amount),
               total_cgst_amount = VALUES(total_cgst_amount),
               total_sgst_amount = VALUES(total_sgst_amount),
               total_invoice_value = VALUES(total_invoice_value),
               rounded_off_total = VALUES(rounded_off_total),
               amount_in_words = VALUES(amount_in_words),
               bank_name = VALUES(bank_name),
               bank_account_no = VALUES(bank_account_no),
               bank_ifsc = VALUES(bank_ifsc),
               jurisdiction_note = VALUES(jurisdiction_note),
               certification_note = VALUES(certification_note),
               status = VALUES(status),
               gst_hold_status = VALUES(gst_hold_status),
               gst_hold_amount = VALUES(gst_hold_amount),
               gst_released_date = VALUES(gst_released_date),
               gst_released_bank_account_id = VALUES(gst_released_bank_account_id),
               gst_released_bank_name = VALUES(gst_released_bank_name)`,
            [
              sanitizeId(d.id, 'invoice', i),
              uid,
              clampString(String(d.workOrderId ?? ''), 128),
              clampString(String(d.workOrderNo ?? ''), 64),
              clampString(String(d.invoiceNo ?? ''), BLUEPRINT_LIMITS.Invoice.invoiceNo.maxLength),
              clampString(String(d.invoiceDate ?? ''), 10),
              clampString(String(d.supplierName ?? ''), BLUEPRINT_LIMITS.Invoice.supplierName.maxLength),
              clampString(String(d.supplierAddress ?? ''), BLUEPRINT_LIMITS.Invoice.supplierAddress.maxLength),
              clampString(String(d.supplierGstin ?? ''), BLUEPRINT_LIMITS.Invoice.supplierGstin.maxLength),
              clampString(String(d.supplierPan ?? ''), BLUEPRINT_LIMITS.Invoice.supplierPan.maxLength),
              clampString(String(d.supplierState ?? ''), BLUEPRINT_LIMITS.Invoice.supplierState.maxLength),
              clampString(String(d.supplierStateCode ?? ''), BLUEPRINT_LIMITS.Invoice.supplierStateCode.maxLength),
              clampString(String(d.supplierContact ?? ''), BLUEPRINT_LIMITS.Invoice.supplierContact.maxLength),
              clampString(String(d.billedToName ?? ''), BLUEPRINT_LIMITS.Invoice.billedToName.maxLength),
              clampString(String(d.billedToAddress ?? ''), BLUEPRINT_LIMITS.Invoice.billedToAddress.maxLength),
              clampString(String(d.billedToGstin ?? ''), BLUEPRINT_LIMITS.Invoice.billedToGstin.maxLength),
              clampString(String(d.billedToPan ?? ''), BLUEPRINT_LIMITS.Invoice.billedToPan.maxLength),
              clampString(String(d.buyersOrderNo ?? ''), BLUEPRINT_LIMITS.Invoice.buyersOrderNo.maxLength),
              clampString(String(d.buyersOrderDate ?? ''), 10),
              clampString(String(d.mbNo ?? ''), BLUEPRINT_LIMITS.Invoice.mbNo.maxLength),
              clampString(String(d.pageNo ?? ''), BLUEPRINT_LIMITS.Invoice.pageNo.maxLength),
              clampString(String(d.receiptVoucherNo ?? ''), BLUEPRINT_LIMITS.Invoice.receiptVoucherNo.maxLength),
              clampString(String(d.receiptVoucherDate ?? ''), 10),
              clampString(String(d.dateOfCompletion ?? ''), 10),
              clampString(String(d.poNo ?? ''), BLUEPRINT_LIMITS.Invoice.poNo.maxLength),
              clampString(String(d.poDate ?? ''), 10),
              JSON.stringify(items),
              toNum(d.totalTaxableAmount),
              toNum(d.totalCgstAmount),
              toNum(d.totalSgstAmount),
              toNum(d.totalInvoiceValue),
              toNum(d.roundedOffTotal),
              clampString(String(d.amountInWords ?? ''), BLUEPRINT_LIMITS.Invoice.amountInWords.maxLength),
              clampString(String(d.bankName ?? ''), BLUEPRINT_LIMITS.Invoice.bankName.maxLength),
              clampString(String(d.bankAccountNo ?? ''), BLUEPRINT_LIMITS.Invoice.bankAccountNo.maxLength),
              clampString(String(d.bankIfsc ?? ''), BLUEPRINT_LIMITS.Invoice.bankIfsc.maxLength),
              clampString(String(d.jurisdictionNote ?? ''), BLUEPRINT_LIMITS.Invoice.jurisdictionNote.maxLength),
              clampString(String(d.certificationNote ?? ''), BLUEPRINT_LIMITS.Invoice.certificationNote.maxLength),
              status,
              gstHoldStatus,
              gstHoldAmount,
              gstReleasedDate,
              gstReleasedBankAccountId,
              gstReleasedBankName,
            ],
          );
        }

        for (let i = 0; i < projectBills.length; i++) {
          const d = projectBills[i];
          const items = Array.isArray(d.items)
            ? d.items.slice(0, BLUEPRINT_LIMITS.ProjectBill.maxItems).map((rawItem, idx) => {
                const it =
                  typeof rawItem === 'object' && rawItem !== null
                    ? (rawItem as Record<string, unknown>)
                    : {};
                const rawSl = String(it.slNo ?? '').trim();
                return computeProjectBillLineItem({
                  slNo: rawSl || String(idx + 1),
                  description: String(it.description ?? ''),
                  bookNo: String(it.bookNo ?? ''),
                  pageNo: String(it.pageNo ?? ''),
                  unit: String(it.unit ?? ''),
                  qty:
                    typeof it.qty === 'number' || typeof it.qty === 'string' ? it.qty : 0,
                  supplyUnitPrice:
                    typeof it.supplyUnitPrice === 'number' || typeof it.supplyUnitPrice === 'string'
                      ? it.supplyUnitPrice
                      : 0,
                  erectionUnitPrice:
                    typeof it.erectionUnitPrice === 'number' ||
                    typeof it.erectionUnitPrice === 'string'
                      ? it.erectionUnitPrice
                      : 0,
                });
              })
            : [];
          const cgstRate =
            typeof d.cgstRate === 'number' || typeof d.cgstRate === 'string'
              ? d.cgstRate
              : DEFAULT_BILL_PROFILE.defaultCgstRate;
          const sgstRate =
            typeof d.sgstRate === 'number' || typeof d.sgstRate === 'string'
              ? d.sgstRate
              : DEFAULT_BILL_PROFILE.defaultSgstRate;
          const totals = computeProjectBillTotals(items, cgstRate, sgstRate);
          const rawWords = String(d.amountInWords ?? '').trim();
          const amountInWords = clampString(
            rawWords || numberToIndianRupeesWords(totals.roundedOffTotal),
            BLUEPRINT_LIMITS.ProjectBill.amountInWords.maxLength,
          );

          await conn.query(
            `INSERT INTO project_bills (
               id, owner_id, work_order_id, name_of_work, contractor_name, work_order_no, gst_no,
               bill_no, po_no, book_no, page_no, items, sub_total, cgst_rate, cgst_amount,
               sgst_rate, sgst_amount, total_amount, rounded_off_total, amount_in_words
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE
               work_order_id = VALUES(work_order_id),
               name_of_work = VALUES(name_of_work),
               contractor_name = VALUES(contractor_name),
               work_order_no = VALUES(work_order_no),
               gst_no = VALUES(gst_no),
               bill_no = VALUES(bill_no),
               po_no = VALUES(po_no),
               book_no = VALUES(book_no),
               page_no = VALUES(page_no),
               items = VALUES(items),
               sub_total = VALUES(sub_total),
               cgst_rate = VALUES(cgst_rate),
               cgst_amount = VALUES(cgst_amount),
               sgst_rate = VALUES(sgst_rate),
               sgst_amount = VALUES(sgst_amount),
               total_amount = VALUES(total_amount),
               rounded_off_total = VALUES(rounded_off_total),
               amount_in_words = VALUES(amount_in_words)`,
            [
              sanitizeId(d.id, 'bill', i),
              uid,
              clampString(String(d.workOrderId ?? ''), 128),
              clampString(
                String(d.nameOfWork ?? ''),
                BLUEPRINT_LIMITS.ProjectBill.nameOfWork.maxLength,
              ),
              clampString(
                String(d.contractorName ?? DEFAULT_BILL_PROFILE.contractorName),
                BLUEPRINT_LIMITS.ProjectBill.contractorName.maxLength,
              ),
              clampString(
                String(d.workOrderNo ?? ''),
                BLUEPRINT_LIMITS.ProjectBill.workOrderNo.maxLength,
              ),
              clampString(
                String(d.gstNo ?? DEFAULT_BILL_PROFILE.gstNo).toUpperCase(),
                BLUEPRINT_LIMITS.ProjectBill.gstNo.maxLength,
              ),
              clampString(String(d.billNo ?? ''), BLUEPRINT_LIMITS.ProjectBill.billNo.maxLength),
              clampString(String(d.poNo ?? ''), BLUEPRINT_LIMITS.ProjectBill.poNo.maxLength),
              clampString(String(d.bookNo ?? ''), BLUEPRINT_LIMITS.ProjectBill.bookNo.maxLength),
              clampString(String(d.pageNo ?? ''), BLUEPRINT_LIMITS.ProjectBill.pageNo.maxLength),
              JSON.stringify(items),
              totals.subTotal,
              totals.cgstRate,
              totals.cgstAmount,
              totals.sgstRate,
              totals.sgstAmount,
              totals.totalAmount,
              totals.roundedOffTotal,
              amountInWords,
            ],
          );
        }

        await conn.commit();

        const counts: BackupSummaryCounts = {
          workOrders: workOrders.length,
          purchaseOrders: purchaseOrders.length,
          earnestMoney: earnestMoney.length,
          securityDeposits: securityDeposits.length,
          inventoryItems: inventoryItems.length,
          labourPayments: labourPayments.length,
          vendors: vendors.length,
          vendorTransactions: vendorTransactions.length,
          gstPayments: gstPayments.length,
          gstTdsReceipts: gstTdsReceipts.length,
          incomeTaxRecords: incomeTaxRecords.length,
          labourCessRecords: labourCessRecords.length,
          projectExpenses: projectExpenses.length,
          pettyCashEntries: pettyCashEntries.length,
          loans: loans.length,
          loanExpenses: loanExpenses.length,
          bankAccounts: bankAccounts.length,
          bankTransactions: bankTransactions.length,
          firmDocuments: firmDocuments.length,
          invoices: invoices.length,
          projectBills: projectBills.length,
          firmDocumentFiles: restoredFilesCount,
        };

        res.json({ ok: true, mode, counts });
      } catch (err) {
        await conn.rollback();
        throw err;
      } finally {
        conn.release();
      }
    }),
  );
}
