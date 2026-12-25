/**
 * Read-only Firebase Cloud Firestore -> MariaDB migration utility.
 *
 * - Reads Firebase data using standard getDoc/getDocs ONLY (never writes or deletes in Firebase).
 * - Creates/updates the matching login account in MariaDB `users` with scrypt password hashing
 *   so your existing Firebase email & password work immediately on your VPS.
 * - Idempotent: uses INSERT ... ON DUPLICATE KEY UPDATE so re-running safely syncs records.
 */

import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { initializeApp } from 'firebase/app';
import { getAuth, signInWithEmailAndPassword } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  query,
  where,
} from 'firebase/firestore';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { hashPassword } from '../server/auth.ts';
import { getMariaPool } from '../server/db.ts';
import {
  calculateSecurityAmount,
  deriveVendorPurchaseBreakdown,
  sanitizeProjectExpenseVendorAllocations,
} from '../src/lib/validation.ts';
import { coerceCircleName } from '../src/lib/sdReminder.ts';
import type {
  BalancePaymentEntry,
  BankTxType,
  InvoiceItem,
  LoanRepaymentEntry,
  PaymentMode,
  ProjectExpensePaymentMode,
  SecurityDepositStatus,
  VendorTxType,
} from '../src/types/domain.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface FirebaseConfigFile {
  projectId: string;
  appId: string;
  apiKey: string;
  authDomain: string;
  firestoreDatabaseId?: string;
  storageBucket?: string;
  messagingSenderId?: string;
}

function promptText(question: string): Promise<string> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

function promptSecret(question: string): Promise<string> {
  return new Promise((resolve) => {
    if (!process.stdin.isTTY) {
      void promptText(question).then(resolve);
      return;
    }
    process.stdout.write(question);
    const stdin = process.stdin;
    const wasRaw = stdin.isRaw;
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');

    let value = '';
    const onData = (ch: string) => {
      if (ch === '\r' || ch === '\n' || ch === '\u0004') {
        stdin.setRawMode(Boolean(wasRaw));
        stdin.pause();
        stdin.removeListener('data', onData);
        process.stdout.write('\n');
        resolve(value);
        return;
      }
      if (ch === '\u0003') {
        stdin.setRawMode(Boolean(wasRaw));
        process.exit(1);
      }
      if (ch === '\u007f' || ch === '\b') {
        if (value.length > 0) {
          value = value.slice(0, -1);
          process.stdout.write('\b \b');
        }
        return;
      }
      value += ch;
      process.stdout.write('*');
    };
    stdin.on('data', onData);
  });
}

function coerceMode(val: unknown): PaymentMode {
  if (val === 'Bank Transfer' || val === 'IMPS' || val === 'UPI' || val === 'Cash' || val === 'Cheque') {
    return val;
  }
  return 'Bank Transfer';
}

function coerceProjectExpenseMode(val: unknown): ProjectExpensePaymentMode {
  if (val === 'Bank Transfer' || val === 'IMPS' || val === 'UPI' || val === 'Cash' || val === 'Cheque' || val === 'None') {
    return val;
  }
  return 'Bank Transfer';
}

function normalizeStringArray(val: unknown, maxItems = 50, maxLen = 120): string[] {
  if (!Array.isArray(val)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of val) {
    const str = String(item ?? '').trim().slice(0, maxLen);
    if (!str || seen.has(str)) continue;
    seen.add(str);
    out.push(str);
    if (out.length >= maxItems) break;
  }
  return out;
}

function serializeOperatorPair(d: Record<string, unknown>): [string, string] {
  return [
    JSON.stringify(normalizeStringArray(d.operatorIds, 50, 128)),
    JSON.stringify(normalizeStringArray(d.operatorNames, 50, 120)),
  ];
}

async function pruneStaleRows(
  conn: PoolConnection,
  tableName: string,
  idColumn: string,
  ownerId: string,
  activeIds: string[],
): Promise<number> {
  const [existingRows] = await conn.query<RowDataPacket[]>(
    `SELECT ${idColumn} AS row_id FROM ${tableName} WHERE owner_id = ?`,
    [ownerId],
  );
  if (existingRows.length === 0) return 0;

  const activeSet = new Set(activeIds);
  const staleIds = existingRows
    .map((r) => String(r.row_id))
    .filter((id) => !activeSet.has(id));
  if (staleIds.length === 0) return 0;

  const CHUNK = 500;
  for (let i = 0; i < staleIds.length; i += CHUNK) {
    const slice = staleIds.slice(i, i + CHUNK);
    const placeholders = slice.map(() => '?').join(', ');
    await conn.query(
      `DELETE FROM ${tableName} WHERE owner_id = ? AND ${idColumn} IN (${placeholders})`,
      [ownerId, ...slice],
    );
  }
  return staleIds.length;
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const forceFullFiles = args.has('--full');
  const skipFiles = args.has('--skip-files');
  const keepDeleted = args.has('--keep-deleted');

  console.log('=== Shiv Enterprise ERP: Firebase Cloud -> MariaDB Migration (Read-Only) ===\n');
  if (forceFullFiles) {
    console.log('Mode: FULL sync (re-downloading all binary document files).');
  } else if (skipFiles) {
    console.log('Mode: DATA ONLY (--skip-files: skipping binary document file downloads).');
  } else {
    console.log('Mode: QUOTA-SAFE sync (skipping already-synced binary document files).');
  }
  if (keepDeleted) {
    console.log('Deletion Sync: OFF (--keep-deleted: retaining extra rows in MariaDB).');
  } else {
    console.log('Deletion Sync: ON (removing MariaDB rows that were deleted in Firebase).');
  }

  const configPath = path.resolve(__dirname, '../firebase-applet-config.json');
  if (!fs.existsSync(configPath)) {
    throw new Error('firebase-applet-config.json not found in project root.');
  }
  const firebaseConfig = JSON.parse(fs.readFileSync(configPath, 'utf8')) as FirebaseConfigFile;

  const email =
    process.env.FIREBASE_EMAIL?.trim() || (await promptText('Firebase Login Email: '));
  const password =
    process.env.FIREBASE_PASSWORD || (await promptSecret('Firebase Login Password: '));

  if (!email || !password) {
    throw new Error('Email and password are required to read your Firebase account data.');
  }

  console.log('\n1) Authenticating with Firebase (read-only)...');
  const app = initializeApp(firebaseConfig);
  const auth = getAuth(app);
  const db = firebaseConfig.firestoreDatabaseId
    ? getFirestore(app, firebaseConfig.firestoreDatabaseId)
    : getFirestore(app);

  const cred = await signInWithEmailAndPassword(auth, email, password);
  const uid = cred.user.uid;
  const normalizedEmail = (cred.user.email || email).toLowerCase();
  console.log(`   Signed in as ${normalizedEmail} (uid: ${uid})`);

  console.log('2) Verifying MariaDB connection & schema...');
  const pool = getMariaPool();
  await pool.query('SELECT 1');
  const [tables] = await pool.query('SHOW TABLES LIKE ?', ['users']);
  if (!Array.isArray(tables) || tables.length === 0) {
    throw new Error(
      'MariaDB tables not found. Run: mariadb -u shiv_erp_user -p shiv_erp < mariadb/schema.sql first.',
    );
  }

  console.log('3) Reading records from Firebase Cloud Firestore...');
  const [wsSnap, userSecSnap] = await Promise.all([
    getDoc(doc(db, 'workspaces', uid)),
    getDoc(doc(db, 'userSecurity', uid)).catch(() => null),
  ]);

  const readCollection = async (name: string) => {
    const q = query(collection(db, name), where('ownerId', '==', uid));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, data: d.data() as Record<string, unknown> }));
  };

  const [
    workspaceMembers,
    workOrders,
    purchaseOrders,
    earnestMoney,
    securityDeposits,
    inventoryItems,
    labourPayments,
    vendors,
    vendorTransactions,
    projectExpenses,
    pettyCashEntries,
    gstPayments,
    gstTdsReceipts,
    incomeTaxRecords,
    labourCessRecords,
    loans,
    loanExpenses,
    bankAccounts,
    bankTransactions,
    firmDocuments,
    invoices,
    projectBills,
  ] = await Promise.all([
    getDocs(query(collection(db, 'workspaceMembers'), where('workspaceOwnerId', '==', uid))).then(
      (snap) => snap.docs.map((d) => ({ id: d.id, data: d.data() as Record<string, unknown> })),
    ),
    readCollection('workOrders'),
    readCollection('purchaseOrders'),
    readCollection('earnestMoney'),
    readCollection('securityDeposits'),
    readCollection('inventoryItems'),
    readCollection('labourPayments'),
    readCollection('vendors'),
    readCollection('vendorTransactions'),
    readCollection('projectExpenses'),
    readCollection('pettyCashEntries'),
    readCollection('gstPayments'),
    readCollection('gstTdsReceipts'),
    readCollection('incomeTaxRecords'),
    readCollection('labourCessRecords'),
    readCollection('loans'),
    readCollection('loanExpenses'),
    readCollection('bankAccounts'),
    readCollection('bankTransactions'),
    readCollection('firmDocuments'),
    readCollection('invoices'),
    readCollection('projectBills'),
  ]);

  // Read existing MariaDB document file metadata so we never re-download unchanged binary chunks
  const existingDocFiles = new Map<string, { fileName: string; fileSize: number }>();
  if (!forceFullFiles && !skipFiles) {
    try {
      const [fileMetaRows] = await pool.query(
        'SELECT doc_id, file_name, file_size FROM firm_document_files WHERE owner_id = ?',
        [uid],
      );
      if (Array.isArray(fileMetaRows)) {
        for (const row of fileMetaRows as { doc_id: string; file_name: string; file_size: number }[]) {
          existingDocFiles.set(String(row.doc_id), {
            fileName: String(row.file_name ?? ''),
            fileSize: Number(row.file_size ?? 0),
          });
        }
      }
    } catch {
      // Ignore if firm_document_files is empty or not readable yet
    }
  }

  // Read binary file chunks ONLY for records missing or changed in MariaDB
  const docFiles = new Map<string, { fileName: string; fileType: string; buffer: Buffer }>();
  let skippedFileCount = 0;
  const syncFileChunksFor = async (
    colName: 'firmDocuments' | 'earnestMoney' | 'workOrders',
    items: { id: string; data: Record<string, unknown> }[],
    fallbackName: string,
  ) => {
    for (const item of items) {
      const hasCloud = Boolean(item.data.hasCloudFile) || Number(item.data.chunkCount ?? 0) > 0;
      if (!hasCloud || skipFiles) continue;

      const remoteFileName = String(item.data.fileName ?? fallbackName);
      const remoteFileSize = Number(item.data.fileSize ?? 0);
      const localMeta = existingDocFiles.get(item.id);
      if (
        !forceFullFiles &&
        localMeta &&
        localMeta.fileSize > 0 &&
        (remoteFileSize === 0 || localMeta.fileSize === remoteFileSize) &&
        localMeta.fileName === remoteFileName
      ) {
        skippedFileCount += 1;
        continue;
      }

      const chunkSnap = await getDocs(
        query(collection(db, colName, item.id, 'fileChunks'), where('ownerId', '==', uid)),
      );
      if (chunkSnap.empty) continue;
      const sorted = chunkSnap.docs
        .map((c) => {
          const cd = c.data() as Record<string, unknown>;
          return {
            chunkIndex: Number(cd.chunkIndex ?? 0),
            data: String(cd.data ?? ''),
          };
        })
        .filter((c) => c.data.length > 0)
        .sort((a, b) => a.chunkIndex - b.chunkIndex);
      if (sorted.length > 0) {
        const buffers = sorted.map((c) => Buffer.from(c.data, 'base64'));
        docFiles.set(item.id, {
          fileName: remoteFileName,
          fileType: String(item.data.fileType ?? 'application/pdf'),
          buffer: Buffer.concat(buffers),
        });
      }
    }
  };
  await syncFileChunksFor('firmDocuments', firmDocuments, 'document.bin');
  await syncFileChunksFor('earnestMoney', earnestMoney, 'emd-copy.pdf');
  await syncFileChunksFor('workOrders', workOrders, 'work-order.pdf');
  if (skippedFileCount > 0) {
    console.log(`   Skipped ${skippedFileCount} already-synced binary file(s) to save Firestore reads.`);
  }

  console.log('4) Ensuring MariaDB schema is up to date & writing records...');
  const conn = await pool.getConnection();
  try {
    // Run idempotent DDL checks before beginning the transaction (DDL implicitly commits in MariaDB)
    const [sdCols] = await conn.query<RowDataPacket[]>(
      "SHOW COLUMNS FROM security_deposits LIKE 'circle_name'",
    );
    if (sdCols.length === 0) {
      await conn.query(
        "ALTER TABLE security_deposits ADD COLUMN circle_name VARCHAR(16) NOT NULL DEFAULT '' AFTER po_number",
      );
      console.log('   Added missing column: security_deposits.circle_name');
    }

    const [expCols] = await conn.query<RowDataPacket[]>(
      "SHOW COLUMNS FROM project_expenses LIKE 'status'",
    );
    if (expCols.length === 0) {
      await conn.query(
        "ALTER TABLE project_expenses ADD COLUMN status VARCHAR(16) NOT NULL DEFAULT 'Paid' AFTER payment_mode",
      );
      console.log('   Added missing column: project_expenses.status');
    }

    await conn.query(`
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

    await conn.query(`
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

    await conn.query(`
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

    await conn.query(`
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

    await conn.query(`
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

    const userTotpChecks: [string, string][] = [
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
      [
        'workspace_owner_id',
        "ALTER TABLE users ADD COLUMN workspace_owner_id VARCHAR(128) NOT NULL DEFAULT '' AFTER id",
      ],
      [
        'full_name',
        "ALTER TABLE users ADD COLUMN full_name VARCHAR(120) NOT NULL DEFAULT '' AFTER password_hash",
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
    ];
    for (const [colName, ddl] of userTotpChecks) {
      const [uCols] = await conn.query<RowDataPacket[]>('SHOW COLUMNS FROM users LIKE ?', [colName]);
      if (uCols.length === 0) {
        await conn.query(ddl);
        console.log(`   Added missing column: users.${colName}`);
      }
    }

    const extraMigrCols: [string, string, string][] = [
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
      ['workspaces', 'custom_loan_client_names', 'ALTER TABLE workspaces ADD COLUMN custom_loan_client_names LONGTEXT NULL'],
      ['work_orders', 'operator_ids', 'ALTER TABLE work_orders ADD COLUMN operator_ids LONGTEXT NULL'],
      ['work_orders', 'operator_names', 'ALTER TABLE work_orders ADD COLUMN operator_names LONGTEXT NULL'],
      ['purchase_orders', 'operator_ids', 'ALTER TABLE purchase_orders ADD COLUMN operator_ids LONGTEXT NULL'],
      ['purchase_orders', 'operator_names', 'ALTER TABLE purchase_orders ADD COLUMN operator_names LONGTEXT NULL'],
      ['earnest_money', 'operator_ids', 'ALTER TABLE earnest_money ADD COLUMN operator_ids LONGTEXT NULL'],
      ['earnest_money', 'operator_names', 'ALTER TABLE earnest_money ADD COLUMN operator_names LONGTEXT NULL'],
      ['security_deposits', 'operator_ids', 'ALTER TABLE security_deposits ADD COLUMN operator_ids LONGTEXT NULL'],
      ['security_deposits', 'operator_names', 'ALTER TABLE security_deposits ADD COLUMN operator_names LONGTEXT NULL'],
      ['inventory_items', 'operator_ids', 'ALTER TABLE inventory_items ADD COLUMN operator_ids LONGTEXT NULL'],
      ['inventory_items', 'operator_names', 'ALTER TABLE inventory_items ADD COLUMN operator_names LONGTEXT NULL'],
      ['labour_payments', 'operator_ids', 'ALTER TABLE labour_payments ADD COLUMN operator_ids LONGTEXT NULL'],
      ['labour_payments', 'operator_names', 'ALTER TABLE labour_payments ADD COLUMN operator_names LONGTEXT NULL'],
      ['vendors', 'operator_ids', 'ALTER TABLE vendors ADD COLUMN operator_ids LONGTEXT NULL'],
      ['vendors', 'operator_names', 'ALTER TABLE vendors ADD COLUMN operator_names LONGTEXT NULL'],
      ['vendor_transactions', 'operator_ids', 'ALTER TABLE vendor_transactions ADD COLUMN operator_ids LONGTEXT NULL'],
      ['vendor_transactions', 'operator_names', 'ALTER TABLE vendor_transactions ADD COLUMN operator_names LONGTEXT NULL'],
      ['project_expenses', 'operator_ids', 'ALTER TABLE project_expenses ADD COLUMN operator_ids LONGTEXT NULL'],
      ['project_expenses', 'operator_names', 'ALTER TABLE project_expenses ADD COLUMN operator_names LONGTEXT NULL'],
      ['petty_cash_entries', 'operator_id', "ALTER TABLE petty_cash_entries ADD COLUMN operator_id VARCHAR(128) NOT NULL DEFAULT ''"],
      ['petty_cash_entries', 'operator_name', "ALTER TABLE petty_cash_entries ADD COLUMN operator_name VARCHAR(120) NOT NULL DEFAULT ''"],
      ['petty_cash_entries', 'operator_ids', 'ALTER TABLE petty_cash_entries ADD COLUMN operator_ids LONGTEXT NULL'],
      ['petty_cash_entries', 'operator_names', 'ALTER TABLE petty_cash_entries ADD COLUMN operator_names LONGTEXT NULL'],
      ['gst_payments', 'operator_ids', 'ALTER TABLE gst_payments ADD COLUMN operator_ids LONGTEXT NULL'],
      ['gst_payments', 'operator_names', 'ALTER TABLE gst_payments ADD COLUMN operator_names LONGTEXT NULL'],
      ['loans', 'operator_ids', 'ALTER TABLE loans ADD COLUMN operator_ids LONGTEXT NULL'],
      ['loans', 'operator_names', 'ALTER TABLE loans ADD COLUMN operator_names LONGTEXT NULL'],
      ['bank_transactions', 'operator_ids', 'ALTER TABLE bank_transactions ADD COLUMN operator_ids LONGTEXT NULL AFTER balance_after'],
      ['bank_transactions', 'operator_names', 'ALTER TABLE bank_transactions ADD COLUMN operator_names LONGTEXT NULL AFTER operator_ids'],
      ['invoices', 'operator_ids', 'ALTER TABLE invoices ADD COLUMN operator_ids LONGTEXT NULL'],
      ['invoices', 'operator_names', 'ALTER TABLE invoices ADD COLUMN operator_names LONGTEXT NULL'],
    ];
    for (const [tbl, colName, ddl] of extraMigrCols) {
      const [mCols] = await conn.query<RowDataPacket[]>(`SHOW COLUMNS FROM ${tbl} LIKE ?`, [colName]);
      if (mCols.length === 0) {
        await conn.query(ddl);
        console.log(`   Added missing column: ${tbl}.${colName}`);
      }
    }

    await conn.beginTransaction();

    // Insert user on first migration, but preserve any VPS password/2FA changes on subsequent syncs
    await conn.query(
      `INSERT INTO users (id, email, password_hash, email_verified)
       VALUES (?, ?, ?, 1)
       ON DUPLICATE KEY UPDATE email = VALUES(email), email_verified = 1`,
      [uid, normalizedEmail, hashPassword(password)],
    );

    if (userSecSnap && userSecSnap.exists()) {
      const secData = userSecSnap.data() as Record<string, unknown>;
      const fbTotpEnabled = Boolean(secData.totpEnabled);
      const fbTotpSecret = String(secData.totpSecret ?? '').trim();
      if (fbTotpEnabled && fbTotpSecret.length >= 16) {
        await conn.query(
          `UPDATE users
           SET totp_enabled = IF(totp_enabled = 0, 1, totp_enabled),
               totp_secret = IF(totp_secret = '', ?, totp_secret)
           WHERE id = ?`,
          [fbTotpSecret, uid],
        );
      }
    }

    let customLoanClientCount = 0;
    if (wsSnap.exists()) {
      const d = wsSnap.data() as Record<string, unknown>;
      const customLoanClientNames = normalizeStringArray(d.customLoanClientNames, 100, 120);
      customLoanClientCount = customLoanClientNames.length;
      await conn.query(
        `INSERT INTO workspaces (id, owner_id, company_name, company_address, currency_code, seeded, custom_loan_client_names)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           company_name = VALUES(company_name),
           company_address = VALUES(company_address),
           currency_code = VALUES(currency_code),
           seeded = VALUES(seeded),
           custom_loan_client_names = VALUES(custom_loan_client_names)`,
        [
          wsSnap.id,
          uid,
          String(d.companyName ?? 'Shiv Enterprise ERP'),
          String(d.companyAddress ?? ''),
          String(d.currencyCode ?? 'INR'),
          d.seeded ? 1 : 0,
          JSON.stringify(customLoanClientNames),
        ],
      );

      const ownerPhoto = typeof d.ownerPhotoDataUrl === 'string' ? d.ownerPhotoDataUrl.trim() : '';
      if (ownerPhoto.startsWith('data:image/') && ownerPhoto.length <= 55000) {
        await conn.query('UPDATE users SET photo_data_url = ? WHERE id = ?', [ownerPhoto, uid]);
      }
    }

    for (const { id, data: d } of workspaceMembers) {
      if (id === uid) continue;
      const memberEmail = String(d.email ?? '').trim().toLowerCase();
      if (!memberEmail) continue;
      const memberRole = d.role === 'Administrator' ? 'Administrator' : 'Operator';
      const allowedClients =
        memberRole === 'Operator' ? normalizeStringArray(d.allowedClients, 50, 120) : [];
      const allowedBorrowers =
        memberRole === 'Operator' ? normalizeStringArray(d.allowedBorrowers, 50, 120) : [];
      const rawPhoto = typeof d.photoDataUrl === 'string' ? d.photoDataUrl.trim() : '';
      const photoDataUrl =
        rawPhoto.startsWith('data:image/') && rawPhoto.length <= 55000 ? rawPhoto : null;

      // Match by id OR existing email in this workspace so VPS-created operators keep their login & passwords
      const [existingUserRows] = await conn.query<RowDataPacket[]>(
        'SELECT id, workspace_owner_id FROM users WHERE id = ? OR LOWER(email) = ? LIMIT 1',
        [id, memberEmail],
      );

      if (existingUserRows.length > 0) {
        const existingRow = existingUserRows[0];
        const existingId = String(existingRow.id);
        const existingOwner = String(existingRow.workspace_owner_id ?? '');
        if (existingId === uid) continue;
        if (existingOwner && existingOwner !== uid) continue;

        await conn.query(
          `UPDATE users
           SET workspace_owner_id = ?,
               email = ?,
               full_name = ?,
               address = ?,
               phone = ?,
               role = ?,
               allowed_clients = ?,
               allowed_borrowers = ?,
               photo_data_url = COALESCE(?, photo_data_url),
               email_verified = 1
           WHERE id = ?`,
          [
            uid,
            memberEmail,
            String(d.name ?? ''),
            String(d.address ?? ''),
            String(d.phone ?? ''),
            memberRole,
            JSON.stringify(allowedClients),
            JSON.stringify(allowedBorrowers),
            photoDataUrl,
            existingId,
          ],
        );
      } else {
        const placeholderPass = hashPassword(crypto.randomBytes(24).toString('base64url'));
        await conn.query(
          `INSERT INTO users (id, workspace_owner_id, email, password_hash, full_name, address, phone, role, allowed_clients, allowed_borrowers, photo_data_url, email_verified)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
          [
            id,
            uid,
            memberEmail,
            placeholderPass,
            String(d.name ?? ''),
            String(d.address ?? ''),
            String(d.phone ?? ''),
            memberRole,
            JSON.stringify(allowedClients),
            JSON.stringify(allowedBorrowers),
            photoDataUrl,
          ],
        );
      }
    }

    for (const { id, data: d } of workOrders) {
      const fileEntry = docFiles.get(id);
      const hasCloudFile = Boolean(fileEntry || d.hasCloudFile);
      const chunkCount = fileEntry ? 1 : Number(d.chunkCount ?? 0);
      const [opIdsJson, opNamesJson] = serializeOperatorPair(d);
      await conn.query(
        `INSERT INTO work_orders (id, owner_id, work_order_no, work_order_date, po_number, po_date, title, client_name, contract_value, start_date, target_date, status, notes, file_name, file_type, file_size, has_cloud_file, chunk_count, operator_ids, operator_names)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           work_order_no = VALUES(work_order_no), work_order_date = VALUES(work_order_date),
           po_number = VALUES(po_number), po_date = VALUES(po_date), title = VALUES(title),
           client_name = VALUES(client_name), contract_value = VALUES(contract_value),
           start_date = VALUES(start_date), target_date = VALUES(target_date),
           status = VALUES(status), notes = VALUES(notes),
           file_name = VALUES(file_name), file_type = VALUES(file_type),
           file_size = VALUES(file_size), has_cloud_file = VALUES(has_cloud_file),
           chunk_count = VALUES(chunk_count),
           operator_ids = VALUES(operator_ids), operator_names = VALUES(operator_names)`,
        [
          id,
          uid,
          String(d.workOrderNo ?? ''),
          String(d.workOrderDate ?? d.startDate ?? ''),
          String(d.poNumber ?? ''),
          String(d.poDate ?? ''),
          String(d.title ?? ''),
          String(d.clientName ?? ''),
          Number(d.contractValue ?? 0),
          String(d.startDate ?? ''),
          String(d.targetDate ?? ''),
          String(d.status ?? 'Active'),
          String(d.notes ?? ''),
          String(d.fileName ?? ''),
          String(d.fileType ?? ''),
          fileEntry ? fileEntry.buffer.length : Number(d.fileSize ?? 0),
          hasCloudFile ? 1 : 0,
          chunkCount,
          opIdsJson,
          opNamesJson,
        ],
      );
      if (fileEntry) {
        await conn.query(
          `INSERT INTO firm_document_files (doc_id, owner_id, file_name, file_type, file_size, file_data)
           VALUES (?, ?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE
             file_name = VALUES(file_name), file_type = VALUES(file_type),
             file_size = VALUES(file_size), file_data = VALUES(file_data)`,
          [id, uid, fileEntry.fileName, fileEntry.fileType, fileEntry.buffer.length, fileEntry.buffer],
        );
      }
    }

    for (const { id, data: d } of purchaseOrders) {
      const [opIdsJson, opNamesJson] = serializeOperatorPair(d);
      await conn.query(
        `INSERT INTO purchase_orders (id, owner_id, work_order_id, work_order_no, po_number, po_date, po_amount, description, status, operator_ids, operator_names)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           work_order_id = VALUES(work_order_id), work_order_no = VALUES(work_order_no),
           po_number = VALUES(po_number), po_date = VALUES(po_date), po_amount = VALUES(po_amount),
           description = VALUES(description), status = VALUES(status),
           operator_ids = VALUES(operator_ids), operator_names = VALUES(operator_names)`,
        [
          id,
          uid,
          String(d.workOrderId ?? ''),
          String(d.workOrderNo ?? ''),
          String(d.poNumber ?? ''),
          String(d.poDate ?? ''),
          Number(d.poAmount ?? 0),
          String(d.description ?? ''),
          String(d.status ?? 'Issued'),
          opIdsJson,
          opNamesJson,
        ],
      );
    }

    for (const { id, data: d } of earnestMoney) {
      const fileEntry = docFiles.get(id);
      const hasCloudFile = Boolean(fileEntry || d.hasCloudFile);
      const chunkCount = fileEntry ? 1 : Number(d.chunkCount ?? 0);
      const [opIdsJson, opNamesJson] = serializeOperatorPair(d);
      await conn.query(
        `INSERT INTO earnest_money (id, owner_id, work_order_id, work_order_no, instrument_no, deposited_amount, interest_rate, deposit_date, withdrawn_amount, withdrawal_date, status, remarks, file_name, file_type, file_size, has_cloud_file, chunk_count, operator_ids, operator_names)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           work_order_id = VALUES(work_order_id), work_order_no = VALUES(work_order_no),
           instrument_no = VALUES(instrument_no), deposited_amount = VALUES(deposited_amount),
           interest_rate = VALUES(interest_rate),
           deposit_date = VALUES(deposit_date), withdrawn_amount = VALUES(withdrawn_amount),
           withdrawal_date = VALUES(withdrawal_date), status = VALUES(status), remarks = VALUES(remarks),
           file_name = VALUES(file_name), file_type = VALUES(file_type),
           file_size = VALUES(file_size), has_cloud_file = VALUES(has_cloud_file),
           chunk_count = VALUES(chunk_count),
           operator_ids = VALUES(operator_ids), operator_names = VALUES(operator_names)`,
        [
          id,
          uid,
          String(d.workOrderId ?? ''),
          String(d.workOrderNo ?? ''),
          String(d.instrumentNo ?? ''),
          Number(d.depositedAmount ?? 0),
          Number(d.interestRate ?? 0),
          String(d.depositDate ?? ''),
          Number(d.withdrawnAmount ?? 0),
          String(d.withdrawalDate ?? ''),
          String(d.status ?? 'Held'),
          String(d.remarks ?? ''),
          String(d.fileName ?? ''),
          String(d.fileType ?? ''),
          fileEntry ? fileEntry.buffer.length : Number(d.fileSize ?? 0),
          hasCloudFile ? 1 : 0,
          chunkCount,
          opIdsJson,
          opNamesJson,
        ],
      );
      if (fileEntry) {
        await conn.query(
          `INSERT INTO firm_document_files (doc_id, owner_id, file_name, file_type, file_size, file_data)
           VALUES (?, ?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE
             file_name = VALUES(file_name), file_type = VALUES(file_type),
             file_size = VALUES(file_size), file_data = VALUES(file_data)`,
          [id, uid, fileEntry.fileName, fileEntry.fileType, fileEntry.buffer.length, fileEntry.buffer],
        );
      }
    }

    for (const { id, data: d } of securityDeposits) {
      const legacyDeposited = Number(d.depositedAmount ?? 0);
      const totalBillValue = Number(d.totalBillValue ?? (legacyDeposited > 0 ? legacyDeposited * 10 : 0));
      const securityAmount = Number(
        d.securityAmount ??
          (legacyDeposited > 0 ? Math.round(legacyDeposited) : calculateSecurityAmount(totalBillValue)),
      );
      const rawStatus = String(d.status ?? 'Held');
      const status: SecurityDepositStatus =
        rawStatus === 'Released' || rawStatus === 'Withdrawn'
          ? 'Released'
          : rawStatus === 'Forfeited'
            ? 'Forfeited'
            : 'Held';

      const [opIdsJson, opNamesJson] = serializeOperatorPair(d);
      await conn.query(
        `INSERT INTO security_deposits (id, owner_id, work_order_id, work_order_no, po_id, po_number, circle_name, sub_division_name, commencement_date, completion_date, cb_no, cb_date, mb_page_no, total_bill_value, security_amount, status, remarks, operator_ids, operator_names)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           work_order_id = VALUES(work_order_id), work_order_no = VALUES(work_order_no),
           po_id = VALUES(po_id), po_number = VALUES(po_number), circle_name = VALUES(circle_name),
           sub_division_name = VALUES(sub_division_name),
           commencement_date = VALUES(commencement_date), completion_date = VALUES(completion_date),
           cb_no = VALUES(cb_no), cb_date = VALUES(cb_date), mb_page_no = VALUES(mb_page_no),
           total_bill_value = VALUES(total_bill_value), security_amount = VALUES(security_amount),
           status = VALUES(status), remarks = VALUES(remarks),
           operator_ids = VALUES(operator_ids), operator_names = VALUES(operator_names)`,
        [
          id,
          uid,
          String(d.workOrderId ?? ''),
          String(d.workOrderNo ?? ''),
          String(d.poId ?? ''),
          String(d.poNumber ?? ''),
          coerceCircleName(d.circleName),
          String(d.subDivisionName ?? ''),
          String(d.commencementDate ?? d.depositDate ?? ''),
          String(d.completionDate ?? d.maturityDate ?? ''),
          String(d.cbNo ?? d.instrumentNo ?? ''),
          String(d.cbDate ?? ''),
          String(d.mbPageNo ?? ''),
          totalBillValue,
          securityAmount,
          status,
          String(d.remarks ?? ''),
          opIdsJson,
          opNamesJson,
        ],
      );
    }

    for (const { id, data: d } of inventoryItems) {
      const [opIdsJson, opNamesJson] = serializeOperatorPair(d);
      await conn.query(
        `INSERT INTO inventory_items (id, owner_id, sku, name, category, unit, quantity, min_threshold, unit_cost, work_order_no, last_updated_date, operator_ids, operator_names)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           sku = VALUES(sku), name = VALUES(name), category = VALUES(category), unit = VALUES(unit),
           quantity = VALUES(quantity), min_threshold = VALUES(min_threshold),
           unit_cost = VALUES(unit_cost), work_order_no = VALUES(work_order_no),
           last_updated_date = VALUES(last_updated_date),
           operator_ids = VALUES(operator_ids), operator_names = VALUES(operator_names)`,
        [
          id,
          uid,
          String(d.sku ?? ''),
          String(d.name ?? ''),
          String(d.category ?? ''),
          String(d.unit ?? ''),
          Number(d.quantity ?? 0),
          Number(d.minThreshold ?? 0),
          Number(d.unitCost ?? 0),
          String(d.workOrderNo ?? ''),
          String(d.lastUpdatedDate ?? ''),
          opIdsJson,
          opNamesJson,
        ],
      );
    }

    for (const { id, data: d } of labourPayments) {
      const netPaid = Number(d.netPaid ?? 0);
      const totalAmount = Number(d.totalAmount ?? netPaid);
      const rawList = Array.isArray(d.balancePayments) ? d.balancePayments : null;
      const legacyBalAmt = Number(d.balancePaidAmount ?? 0);
      const legacyBalDate = String(d.balancePaymentDate ?? '');
      const legacyBalVch = String(d.balanceVoucherNo ?? '');
      const balancePayments: BalancePaymentEntry[] = rawList
        ? rawList.map((item) => {
            const obj = (item ?? {}) as Record<string, unknown>;
            const bId = String(obj.bankAccountId ?? '');
            return {
              amount: Number(obj.amount ?? 0),
              paymentDate: String(obj.paymentDate ?? ''),
              voucherNo: String(obj.voucherNo ?? ''),
              ...(obj.paymentMode ? { paymentMode: coerceMode(obj.paymentMode) } : {}),
              ...(bId ? { bankAccountId: bId, bankAccountName: String(obj.bankAccountName ?? '') } : {}),
            };
          })
        : legacyBalAmt > 0 || legacyBalDate || legacyBalVch
          ? [{ amount: legacyBalAmt, paymentDate: legacyBalDate, voucherNo: legacyBalVch }]
          : [];
      const balancePaidAmount =
        balancePayments.length > 0
          ? Math.round(balancePayments.reduce((s, bp) => s + bp.amount, 0) * 100) / 100
          : legacyBalAmt;
      const initialPaid = Number(
        d.initialPaid ?? Math.max(0, Math.round((netPaid - balancePaidAmount) * 100) / 100),
      );
      const balanceAmount = Number(
        d.balanceAmount ?? Math.max(0, Math.round((totalAmount - netPaid) * 100) / 100),
      );

      const [opIdsJson, opNamesJson] = serializeOperatorPair(d);
      await conn.query(
        `INSERT INTO labour_payments (id, owner_id, work_order_id, work_order_no, worker_name, trade, payment_date, days_worked, daily_rate, deductions, total_amount, initial_paid, balance_paid_amount, balance_payment_date, balance_voucher_no, balance_payments, net_paid, balance_amount, payment_mode, bank_account_id, bank_account_name, voucher_no, operator_ids, operator_names)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           work_order_id = VALUES(work_order_id), work_order_no = VALUES(work_order_no),
           worker_name = VALUES(worker_name), trade = VALUES(trade), payment_date = VALUES(payment_date),
           days_worked = VALUES(days_worked), daily_rate = VALUES(daily_rate), deductions = VALUES(deductions),
           total_amount = VALUES(total_amount), initial_paid = VALUES(initial_paid),
           balance_paid_amount = VALUES(balance_paid_amount), balance_payment_date = VALUES(balance_payment_date),
           balance_voucher_no = VALUES(balance_voucher_no), balance_payments = VALUES(balance_payments),
           net_paid = VALUES(net_paid), balance_amount = VALUES(balance_amount),
           payment_mode = VALUES(payment_mode), bank_account_id = VALUES(bank_account_id),
           bank_account_name = VALUES(bank_account_name), voucher_no = VALUES(voucher_no),
           operator_ids = VALUES(operator_ids), operator_names = VALUES(operator_names)`,
        [
          id,
          uid,
          String(d.workOrderId ?? ''),
          String(d.workOrderNo ?? ''),
          String(d.workerName ?? ''),
          String(d.trade ?? ''),
          String(d.paymentDate ?? ''),
          Number(d.daysWorked ?? 0),
          Number(d.dailyRate ?? 0),
          Number(d.deductions ?? 0),
          totalAmount,
          initialPaid,
          balancePaidAmount,
          legacyBalDate,
          legacyBalVch,
          JSON.stringify(balancePayments),
          netPaid,
          balanceAmount,
          coerceMode(d.paymentMode),
          String(d.bankAccountId ?? ''),
          String(d.bankAccountName ?? ''),
          String(d.voucherNo ?? ''),
          opIdsJson,
          opNamesJson,
        ],
      );
    }

    for (const { id, data: d } of vendors) {
      const [opIdsJson, opNamesJson] = serializeOperatorPair(d);
      await conn.query(
        `INSERT INTO vendors (id, owner_id, vendor_name, contact_person, phone, category, gst_or_tax_id, opening_balance, operator_ids, operator_names)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           vendor_name = VALUES(vendor_name), contact_person = VALUES(contact_person),
           phone = VALUES(phone), category = VALUES(category),
           gst_or_tax_id = VALUES(gst_or_tax_id), opening_balance = VALUES(opening_balance),
           operator_ids = VALUES(operator_ids), operator_names = VALUES(operator_names)`,
        [
          id,
          uid,
          String(d.vendorName ?? ''),
          String(d.contactPerson ?? ''),
          String(d.phone ?? ''),
          String(d.category ?? ''),
          String(d.gstOrTaxId ?? ''),
          Number(d.openingBalance ?? 0),
          opIdsJson,
          opNamesJson,
        ],
      );
    }

    for (const { id, data: d } of vendorTransactions) {
      const txType = (d.txType as VendorTxType) ?? 'Purchase';
      const breakdown = deriveVendorPurchaseBreakdown({
        txType,
        amount: Number(d.amount ?? 0),
        baseAmount: typeof d.baseAmount === 'number' ? d.baseAmount : null,
        gstAmount: typeof d.gstAmount === 'number' ? d.gstAmount : null,
      });

      const [opIdsJson, opNamesJson] = serializeOperatorPair(d);
      await conn.query(
        `INSERT INTO vendor_transactions (id, owner_id, vendor_id, vendor_name, work_order_no, tx_type, tx_date, amount, base_amount, gst_amount, reference_no, payment_mode, bank_account_id, bank_account_name, project_expense_id, description, operator_ids, operator_names)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           vendor_id = VALUES(vendor_id), vendor_name = VALUES(vendor_name),
           work_order_no = VALUES(work_order_no), tx_type = VALUES(tx_type), tx_date = VALUES(tx_date),
           amount = VALUES(amount), base_amount = VALUES(base_amount), gst_amount = VALUES(gst_amount),
           reference_no = VALUES(reference_no), payment_mode = VALUES(payment_mode),
           bank_account_id = VALUES(bank_account_id), bank_account_name = VALUES(bank_account_name),
           project_expense_id = VALUES(project_expense_id), description = VALUES(description),
           operator_ids = VALUES(operator_ids), operator_names = VALUES(operator_names)`,
        [
          id,
          uid,
          String(d.vendorId ?? ''),
          String(d.vendorName ?? ''),
          String(d.workOrderNo ?? ''),
          txType,
          String(d.txDate ?? ''),
          breakdown.totalAmount,
          breakdown.baseAmount,
          breakdown.gstAmount,
          String(d.referenceNo ?? ''),
          String(d.paymentMode ?? 'Credit'),
          String(d.bankAccountId ?? ''),
          String(d.bankAccountName ?? ''),
          String(d.projectExpenseId ?? ''),
          String(d.description ?? ''),
          opIdsJson,
          opNamesJson,
        ],
      );
    }

    for (const { id, data: d } of projectExpenses) {
      const peMode = coerceProjectExpenseMode(d.paymentMode);
      const peBankId = peMode === 'None' ? '' : String(d.bankAccountId ?? '');
      const peBankName = peBankId ? String(d.bankAccountName ?? '') : '';
      const peLoanId = String(d.loanId ?? '');
      const peBorrowerName = peLoanId ? String(d.borrowerName ?? '') : '';
      const peVendorAllocations = sanitizeProjectExpenseVendorAllocations(d.vendorAllocations);
      const [opIdsJson, opNamesJson] = serializeOperatorPair(d);
      await conn.query(
        `INSERT INTO project_expenses (id, owner_id, work_order_id, work_order_no, expense_date, category, title, paid_to, amount, payment_mode, bank_account_id, bank_account_name, loan_id, borrower_name, vendor_allocations, status, voucher_no, remarks, operator_ids, operator_names)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           work_order_id = VALUES(work_order_id), work_order_no = VALUES(work_order_no),
           expense_date = VALUES(expense_date), category = VALUES(category), title = VALUES(title),
           paid_to = VALUES(paid_to), amount = VALUES(amount), payment_mode = VALUES(payment_mode),
           bank_account_id = VALUES(bank_account_id), bank_account_name = VALUES(bank_account_name),
           loan_id = VALUES(loan_id), borrower_name = VALUES(borrower_name),
           vendor_allocations = VALUES(vendor_allocations), status = VALUES(status),
           voucher_no = VALUES(voucher_no), remarks = VALUES(remarks),
           operator_ids = VALUES(operator_ids), operator_names = VALUES(operator_names)`,
        [
          id,
          uid,
          String(d.workOrderId ?? ''),
          String(d.workOrderNo ?? ''),
          String(d.expenseDate ?? ''),
          String(d.category ?? ''),
          String(d.title ?? ''),
          String(d.paidTo ?? ''),
          Number(d.amount ?? 0),
          peMode,
          peBankId,
          peBankName,
          peLoanId,
          peBorrowerName,
          JSON.stringify(peVendorAllocations),
          d.status === 'Unpaid' ? 'Unpaid' : 'Paid',
          String(d.voucherNo ?? ''),
          String(d.remarks ?? ''),
          opIdsJson,
          opNamesJson,
        ],
      );
    }

    for (const { id, data: d } of pettyCashEntries) {
      const entryType = d.entryType === 'Cash In' ? 'Cash In' : 'Cash Out';
      const pcBankId = String(d.bankAccountId ?? '');
      const rawPcBankName = String(d.bankAccountName ?? '').trim();
      const pcBankName = pcBankId
        ? rawPcBankName
        : rawPcBankName === 'Cash' || rawPcBankName === 'None'
          ? rawPcBankName
          : '';
      const pcLoanId = String(d.loanId ?? '');
      const pcBorrowerName = pcLoanId ? String(d.borrowerName ?? '') : '';
      const [opIdsJson, opNamesJson] = serializeOperatorPair(d);
      await conn.query(
        `INSERT INTO petty_cash_entries (id, owner_id, entry_date, entry_type, category, title, party_name, amount, voucher_no, bank_account_id, bank_account_name, loan_id, borrower_name, operator_id, operator_name, operator_ids, operator_names, remarks)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           entry_date = VALUES(entry_date), entry_type = VALUES(entry_type), category = VALUES(category),
           title = VALUES(title), party_name = VALUES(party_name), amount = VALUES(amount),
           voucher_no = VALUES(voucher_no), bank_account_id = VALUES(bank_account_id),
           bank_account_name = VALUES(bank_account_name), loan_id = VALUES(loan_id),
           borrower_name = VALUES(borrower_name),
           operator_id = VALUES(operator_id), operator_name = VALUES(operator_name),
           operator_ids = VALUES(operator_ids), operator_names = VALUES(operator_names),
           remarks = VALUES(remarks)`,
        [
          id,
          uid,
          String(d.entryDate ?? ''),
          entryType,
          String(d.category ?? ''),
          String(d.title ?? ''),
          String(d.partyName ?? ''),
          Number(d.amount ?? 0),
          String(d.voucherNo ?? ''),
          pcBankId,
          pcBankName,
          pcLoanId,
          pcBorrowerName,
          String(d.operatorId ?? ''),
          String(d.operatorName ?? ''),
          opIdsJson,
          opNamesJson,
          String(d.remarks ?? ''),
        ],
      );
    }

    for (const { id, data: d } of gstPayments) {
      const [opIdsJson, opNamesJson] = serializeOperatorPair(d);
      await conn.query(
        `INSERT INTO gst_payments (id, owner_id, work_order_id, work_order_no, payment_date, amount, payment_mode, bank_account_id, bank_account_name, challan_no, remarks, operator_ids, operator_names)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           work_order_id = VALUES(work_order_id), work_order_no = VALUES(work_order_no),
           payment_date = VALUES(payment_date), amount = VALUES(amount), payment_mode = VALUES(payment_mode),
           bank_account_id = VALUES(bank_account_id), bank_account_name = VALUES(bank_account_name),
           challan_no = VALUES(challan_no), remarks = VALUES(remarks),
           operator_ids = VALUES(operator_ids), operator_names = VALUES(operator_names)`,
        [
          id,
          uid,
          String(d.workOrderId ?? ''),
          String(d.workOrderNo ?? ''),
          String(d.paymentDate ?? ''),
          Number(d.amount ?? 0),
          coerceMode(d.paymentMode),
          String(d.bankAccountId ?? ''),
          String(d.bankAccountName ?? ''),
          String(d.challanNo ?? ''),
          String(d.remarks ?? ''),
          opIdsJson,
          opNamesJson,
        ],
      );
    }

    await conn.query(`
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

    for (const { id, data: d } of gstTdsReceipts) {
      const [opIdsJson, opNamesJson] = serializeOperatorPair(d);
      const cgstAmt = Number(d.cgstTdsAmount ?? 0);
      const sgstAmt = Number(d.sgstTdsAmount ?? 0);
      const totalAmt = Number(d.amount ?? Math.round((cgstAmt + sgstAmt) * 100) / 100);
      await conn.query(
        `INSERT INTO gst_tds_receipts
         (id, owner_id, work_order_id, work_order_no, invoice_id, invoice_no, received_date, cgst_tds_amount, sgst_tds_amount, amount, portal_reference_no, remarks, operator_ids, operator_names)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           work_order_id = VALUES(work_order_id), work_order_no = VALUES(work_order_no),
           invoice_id = VALUES(invoice_id), invoice_no = VALUES(invoice_no),
           received_date = VALUES(received_date), cgst_tds_amount = VALUES(cgst_tds_amount),
           sgst_tds_amount = VALUES(sgst_tds_amount), amount = VALUES(amount),
           portal_reference_no = VALUES(portal_reference_no), remarks = VALUES(remarks),
           operator_ids = VALUES(operator_ids), operator_names = VALUES(operator_names)`,
        [
          id,
          uid,
          String(d.workOrderId ?? ''),
          String(d.workOrderNo ?? ''),
          String(d.invoiceId ?? ''),
          String(d.invoiceNo ?? ''),
          String(d.receivedDate ?? ''),
          cgstAmt,
          sgstAmt,
          totalAmt,
          String(d.portalReferenceNo ?? ''),
          String(d.remarks ?? ''),
          opIdsJson,
          opNamesJson,
        ],
      );
    }

    await conn.query(`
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

    for (const { id, data: d } of incomeTaxRecords) {
      const [opIdsJson, opNamesJson] = serializeOperatorPair(d);
      const rType = String(d.recordType ?? 'TDS Deducted (Invoice)');
      const bankId = rType === 'TDS Deducted (Invoice)' ? '' : String(d.bankAccountId ?? '');
      const bankName = bankId ? String(d.bankAccountName ?? '') : '';
      await conn.query(
        `INSERT INTO income_tax_records
         (id, owner_id, work_order_id, work_order_no, record_date, record_type, financial_year, challan_or_cert_no, pan_or_tan, taxable_value, amount, payment_mode, bank_account_id, bank_account_name, remarks, operator_ids, operator_names)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           work_order_id = VALUES(work_order_id), work_order_no = VALUES(work_order_no),
           record_date = VALUES(record_date), record_type = VALUES(record_type),
           financial_year = VALUES(financial_year), challan_or_cert_no = VALUES(challan_or_cert_no),
           pan_or_tan = VALUES(pan_or_tan), taxable_value = VALUES(taxable_value),
           amount = VALUES(amount), payment_mode = VALUES(payment_mode),
           bank_account_id = VALUES(bank_account_id), bank_account_name = VALUES(bank_account_name),
           remarks = VALUES(remarks), operator_ids = VALUES(operator_ids), operator_names = VALUES(operator_names)`,
        [
          id,
          uid,
          String(d.workOrderId ?? ''),
          String(d.workOrderNo ?? ''),
          String(d.recordDate ?? ''),
          rType,
          String(d.financialYear ?? ''),
          String(d.challanOrCertNo ?? ''),
          String(d.panOrTan ?? ''),
          Number(d.taxableValue ?? 0),
          Number(d.amount ?? 0),
          coerceMode(d.paymentMode),
          bankId,
          bankName,
          String(d.remarks ?? ''),
          opIdsJson,
          opNamesJson,
        ],
      );
    }

    await conn.query(`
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

    for (const { id, data: d } of labourCessRecords) {
      const [opIdsJson, opNamesJson] = serializeOperatorPair(d);
      const rType = String(d.recordType ?? 'Cess Deducted (Invoice)');
      const bankId = rType === 'Cess Deducted (Invoice)' ? '' : String(d.bankAccountId ?? '');
      const bankName = bankId ? String(d.bankAccountName ?? '') : '';
      await conn.query(
        `INSERT INTO labour_cess_records
         (id, owner_id, work_order_id, work_order_no, record_date, record_type, financial_year, challan_or_ref_no, department_name, gross_bill_value, amount, payment_mode, bank_account_id, bank_account_name, remarks, operator_ids, operator_names)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           work_order_id = VALUES(work_order_id), work_order_no = VALUES(work_order_no),
           record_date = VALUES(record_date), record_type = VALUES(record_type),
           financial_year = VALUES(financial_year), challan_or_ref_no = VALUES(challan_or_ref_no),
           department_name = VALUES(department_name), gross_bill_value = VALUES(gross_bill_value),
           amount = VALUES(amount), payment_mode = VALUES(payment_mode),
           bank_account_id = VALUES(bank_account_id), bank_account_name = VALUES(bank_account_name),
           remarks = VALUES(remarks), operator_ids = VALUES(operator_ids), operator_names = VALUES(operator_names)`,
        [
          id,
          uid,
          String(d.workOrderId ?? ''),
          String(d.workOrderNo ?? ''),
          String(d.recordDate ?? ''),
          rType,
          String(d.financialYear ?? ''),
          String(d.challanOrRefNo ?? ''),
          String(d.departmentName ?? ''),
          Number(d.grossBillValue ?? 0),
          Number(d.amount ?? 0),
          coerceMode(d.paymentMode),
          bankId,
          bankName,
          String(d.remarks ?? ''),
          opIdsJson,
          opNamesJson,
        ],
      );
    }

    for (const { id, data: d } of loans) {
      const loanAmount = Number(d.loanAmount ?? 0);
      const legacyPaidAmount = Number(d.paidAmount ?? 0);
      const legacyPaidDate = String(d.paidDate ?? '');
      const legacyMode = coerceMode(d.paymentMode);
      const rawList = Array.isArray(d.repayments) ? d.repayments : null;
      const repayments: LoanRepaymentEntry[] = rawList
        ? rawList.map((item) => {
            const obj = (item ?? {}) as Record<string, unknown>;
            const rBankId = String(obj.bankAccountId ?? '');
            return {
              amount: Number(obj.amount ?? 0),
              paidDate: String(obj.paidDate ?? ''),
              paymentMode: coerceMode(obj.paymentMode),
              ...(rBankId ? { bankAccountId: rBankId, bankAccountName: String(obj.bankAccountName ?? '') } : {}),
            };
          })
        : legacyPaidAmount > 0 && legacyPaidDate
          ? [{ amount: legacyPaidAmount, paidDate: legacyPaidDate, paymentMode: legacyMode }]
          : [];
      const paidAmount =
        repayments.length > 0
          ? Math.min(loanAmount, Math.round(repayments.reduce((s, r) => s + r.amount, 0) * 100) / 100)
          : legacyPaidAmount;
      const paidDate =
        repayments.length > 0 ? repayments[repayments.length - 1].paidDate : legacyPaidDate;
      const paymentMode =
        repayments.length > 0 ? repayments[repayments.length - 1].paymentMode : legacyMode;

      const loanBankId = String(d.bankAccountId ?? '');
      const loanBankName = loanBankId ? String(d.bankAccountName ?? '') : '';
      const [opIdsJson, opNamesJson] = serializeOperatorPair(d);
      await conn.query(
        `INSERT INTO loans (id, owner_id, borrower_name, loan_amount, loan_date, custom_field_label, custom_field_value, paid_amount, paid_date, payment_mode, bank_account_id, bank_account_name, repayments, payment_details, status, operator_ids, operator_names)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           borrower_name = VALUES(borrower_name), loan_amount = VALUES(loan_amount),
           loan_date = VALUES(loan_date), custom_field_label = VALUES(custom_field_label),
           custom_field_value = VALUES(custom_field_value), paid_amount = VALUES(paid_amount),
           paid_date = VALUES(paid_date), payment_mode = VALUES(payment_mode),
           bank_account_id = VALUES(bank_account_id), bank_account_name = VALUES(bank_account_name),
           repayments = VALUES(repayments), payment_details = VALUES(payment_details),
           status = VALUES(status),
           operator_ids = VALUES(operator_ids), operator_names = VALUES(operator_names)`,
        [
          id,
          uid,
          String(d.borrowerName ?? ''),
          loanAmount,
          String(d.loanDate ?? ''),
          String(d.customFieldLabel ?? ''),
          String(d.customFieldValue ?? ''),
          paidAmount,
          paidDate,
          paymentMode,
          loanBankId,
          loanBankName,
          JSON.stringify(repayments),
          String(d.paymentDetails ?? ''),
          String(d.status ?? 'Pending'),
          opIdsJson,
          opNamesJson,
        ],
      );
    }

    for (const { id, data: d } of loanExpenses) {
      const vendorId = String(d.vendorId ?? '');
      const vendorName = String(d.vendorName ?? '');
      const status = d.status === 'Unpaid' ? 'Unpaid' : 'Paid';
      await conn.query(
        `INSERT INTO loan_expenses (id, owner_id, loan_id, borrower_name, work_order_id, work_order_no, client_name, expense_date, expense_type, title, paid_to, project_expense_id, vendor_id, vendor_name, status, amount, payment_mode, bank_account_id, bank_account_name, remarks)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           loan_id = VALUES(loan_id), borrower_name = VALUES(borrower_name),
           work_order_id = VALUES(work_order_id), work_order_no = VALUES(work_order_no),
           client_name = VALUES(client_name), expense_date = VALUES(expense_date),
           expense_type = VALUES(expense_type), title = VALUES(title),
           paid_to = VALUES(paid_to), project_expense_id = VALUES(project_expense_id),
           vendor_id = VALUES(vendor_id), vendor_name = VALUES(vendor_name),
           status = VALUES(status), amount = VALUES(amount),
           payment_mode = VALUES(payment_mode), bank_account_id = VALUES(bank_account_id),
           bank_account_name = VALUES(bank_account_name), remarks = VALUES(remarks)`,
        [
          id,
          uid,
          String(d.loanId ?? ''),
          String(d.borrowerName ?? ''),
          String(d.workOrderId ?? ''),
          String(d.workOrderNo ?? ''),
          String(d.clientName ?? ''),
          String(d.expenseDate ?? ''),
          String(d.expenseType ?? 'Misc Exp'),
          String(d.title ?? ''),
          String(d.paidTo ?? ''),
          String(d.projectExpenseId ?? ''),
          vendorId,
          vendorName,
          status,
          Number(d.amount ?? 0),
          String(d.paymentMode ?? 'Bank Transfer'),
          String(d.bankAccountId ?? ''),
          String(d.bankAccountName ?? ''),
          String(d.remarks ?? ''),
        ],
      );
    }

    for (const { id, data: d } of bankAccounts) {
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
          id,
          uid,
          String(d.bankName ?? ''),
          String(d.accountHolderName ?? ''),
          String(d.accountNumber ?? ''),
          String(d.ifscCode ?? ''),
          String(d.branchName ?? ''),
          String(d.accountType ?? 'Current'),
          Number(d.openingBalance ?? 0),
          String(d.upiId ?? ''),
          String(d.status ?? 'Active'),
          String(d.remarks ?? ''),
        ],
      );
    }

    for (const { id, data: d } of bankTransactions) {
      const txType: BankTxType = d.txType === 'Debit' ? 'Debit' : 'Credit';
      const opIds = Array.isArray(d.operatorIds)
        ? d.operatorIds.map((v) => String(v ?? '').trim()).filter(Boolean)
        : [];
      const opNames = Array.isArray(d.operatorNames)
        ? d.operatorNames.map((v) => String(v ?? '').trim()).filter(Boolean)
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
          id,
          uid,
          String(d.bankAccountId ?? ''),
          String(d.bankAccountName ?? 'Bank Account'),
          String(d.txDate ?? ''),
          txType,
          Math.max(0.01, Number(d.amount ?? 0)),
          coerceMode(d.paymentMode),
          String(d.referenceNo ?? ''),
          String(d.description ?? ''),
          Math.max(0, Number(d.balanceAfter ?? 0)),
          JSON.stringify(opIds),
          JSON.stringify(opNames),
        ],
      );
    }

    for (const { id, data: d } of firmDocuments) {
      const fileEntry = docFiles.get(id);
      const hasCloudFile = Boolean(fileEntry || d.hasCloudFile);
      const chunkCount = fileEntry ? 1 : Number(d.chunkCount ?? 0);

      await conn.query(
        `INSERT INTO firm_documents (id, owner_id, document_type, document_title, document_number, issuing_authority, issue_date, expiry_date, file_name, file_type, file_size, has_local_file, has_cloud_file, chunk_count, remarks)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           document_type = VALUES(document_type), document_title = VALUES(document_title),
           document_number = VALUES(document_number), issuing_authority = VALUES(issuing_authority),
           issue_date = VALUES(issue_date), expiry_date = VALUES(expiry_date),
           file_name = VALUES(file_name), file_type = VALUES(file_type), file_size = VALUES(file_size),
           has_local_file = VALUES(has_local_file), has_cloud_file = VALUES(has_cloud_file),
           chunk_count = VALUES(chunk_count), remarks = VALUES(remarks)`,
        [
          id,
          uid,
          String(d.documentType ?? ''),
          String(d.documentTitle ?? ''),
          String(d.documentNumber ?? ''),
          String(d.issuingAuthority ?? ''),
          String(d.issueDate ?? ''),
          String(d.expiryDate ?? ''),
          String(d.fileName ?? ''),
          String(d.fileType ?? 'application/pdf'),
          fileEntry ? fileEntry.buffer.length : Number(d.fileSize ?? 0),
          d.hasLocalFile ? 1 : 0,
          hasCloudFile ? 1 : 0,
          chunkCount,
          String(d.remarks ?? ''),
        ],
      );

      if (fileEntry) {
        await conn.query(
          `INSERT INTO firm_document_files (doc_id, owner_id, file_name, file_type, file_size, file_data)
           VALUES (?, ?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE
             file_name = VALUES(file_name), file_type = VALUES(file_type),
             file_size = VALUES(file_size), file_data = VALUES(file_data)`,
          [
            id,
            uid,
            fileEntry.fileName,
            fileEntry.fileType,
            fileEntry.buffer.length,
            fileEntry.buffer,
          ],
        );
      }
    }

    for (const { id, data: d } of invoices) {
      const rawItems = Array.isArray(d.items) ? d.items : [];
      const items: InvoiceItem[] = rawItems.map((it) => {
        const entry = (it && typeof it === 'object' ? it : {}) as Record<string, unknown>;
        return {
          description: String(entry.description ?? ''),
          sac: String(entry.sac ?? ''),
          taxableAmount: Number(entry.taxableAmount ?? 0),
          cgstRate: Number(entry.cgstRate ?? 0),
          cgstAmount: Number(entry.cgstAmount ?? 0),
          sgstRate: Number(entry.sgstRate ?? 0),
          sgstAmount: Number(entry.sgstAmount ?? 0),
          lineTotal: Number(entry.lineTotal ?? 0),
        };
      });

      const [opIdsJson, opNamesJson] = serializeOperatorPair(d);
      await conn.query(
        `INSERT INTO invoices (id, owner_id, work_order_id, work_order_no, invoice_no, invoice_date, supplier_name, supplier_address, supplier_gstin, supplier_pan, supplier_state, supplier_state_code, supplier_contact, billed_to_name, billed_to_address, billed_to_gstin, billed_to_pan, buyers_order_no, buyers_order_date, mb_no, page_no, receipt_voucher_no, receipt_voucher_date, date_of_completion, po_no, po_date, items, total_taxable_amount, total_cgst_amount, total_sgst_amount, total_invoice_value, rounded_off_total, amount_in_words, bank_name, bank_account_no, bank_ifsc, jurisdiction_note, certification_note, status, gst_hold_status, gst_hold_amount, gst_released_date, gst_released_bank_account_id, gst_released_bank_name, operator_ids, operator_names)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           work_order_id = VALUES(work_order_id), work_order_no = VALUES(work_order_no),
           invoice_no = VALUES(invoice_no), invoice_date = VALUES(invoice_date),
           supplier_name = VALUES(supplier_name), supplier_address = VALUES(supplier_address),
           supplier_gstin = VALUES(supplier_gstin), supplier_pan = VALUES(supplier_pan),
           supplier_state = VALUES(supplier_state), supplier_state_code = VALUES(supplier_state_code),
           supplier_contact = VALUES(supplier_contact), billed_to_name = VALUES(billed_to_name),
           billed_to_address = VALUES(billed_to_address), billed_to_gstin = VALUES(billed_to_gstin),
           billed_to_pan = VALUES(billed_to_pan), buyers_order_no = VALUES(buyers_order_no),
           buyers_order_date = VALUES(buyers_order_date), mb_no = VALUES(mb_no), page_no = VALUES(page_no),
           receipt_voucher_no = VALUES(receipt_voucher_no), receipt_voucher_date = VALUES(receipt_voucher_date),
           date_of_completion = VALUES(date_of_completion), po_no = VALUES(po_no), po_date = VALUES(po_date),
           items = VALUES(items), total_taxable_amount = VALUES(total_taxable_amount),
           total_cgst_amount = VALUES(total_cgst_amount), total_sgst_amount = VALUES(total_sgst_amount),
           total_invoice_value = VALUES(total_invoice_value), rounded_off_total = VALUES(rounded_off_total),
           amount_in_words = VALUES(amount_in_words), bank_name = VALUES(bank_name),
           bank_account_no = VALUES(bank_account_no), bank_ifsc = VALUES(bank_ifsc),
           jurisdiction_note = VALUES(jurisdiction_note), certification_note = VALUES(certification_note),
           status = VALUES(status), gst_hold_status = VALUES(gst_hold_status),
           gst_hold_amount = VALUES(gst_hold_amount), gst_released_date = VALUES(gst_released_date),
           gst_released_bank_account_id = VALUES(gst_released_bank_account_id),
           gst_released_bank_name = VALUES(gst_released_bank_name),
           operator_ids = VALUES(operator_ids), operator_names = VALUES(operator_names)`,
        [
          id,
          uid,
          String(d.workOrderId ?? ''),
          String(d.workOrderNo ?? ''),
          String(d.invoiceNo ?? ''),
          String(d.invoiceDate ?? ''),
          String(d.supplierName ?? ''),
          String(d.supplierAddress ?? ''),
          String(d.supplierGstin ?? ''),
          String(d.supplierPan ?? ''),
          String(d.supplierState ?? ''),
          String(d.supplierStateCode ?? ''),
          String(d.supplierContact ?? ''),
          String(d.billedToName ?? ''),
          String(d.billedToAddress ?? ''),
          String(d.billedToGstin ?? ''),
          String(d.billedToPan ?? ''),
          String(d.buyersOrderNo ?? ''),
          String(d.buyersOrderDate ?? ''),
          String(d.mbNo ?? ''),
          String(d.pageNo ?? ''),
          String(d.receiptVoucherNo ?? ''),
          String(d.receiptVoucherDate ?? ''),
          String(d.dateOfCompletion ?? ''),
          String(d.poNo ?? ''),
          String(d.poDate ?? ''),
          JSON.stringify(items),
          Number(d.totalTaxableAmount ?? 0),
          Number(d.totalCgstAmount ?? 0),
          Number(d.totalSgstAmount ?? 0),
          Number(d.totalInvoiceValue ?? 0),
          Number(d.roundedOffTotal ?? 0),
          String(d.amountInWords ?? ''),
          String(d.bankName ?? ''),
          String(d.bankAccountNo ?? ''),
          String(d.bankIfsc ?? ''),
          String(d.jurisdictionNote ?? ''),
          String(d.certificationNote ?? ''),
          String(d.status ?? 'Draft'),
          String(d.gstHoldStatus ?? 'None'),
          Number(d.gstHoldAmount ?? 0),
          String(d.gstReleasedDate ?? ''),
          String(d.gstReleasedBankAccountId ?? ''),
          String(d.gstReleasedBankName ?? ''),
          opIdsJson,
          opNamesJson,
        ],
      );
    }

    for (const { id, data: d } of projectBills) {
      const rawItems = Array.isArray(d.items) ? d.items : [];
      const items = rawItems.map((it, idx) => {
        const entry = (it && typeof it === 'object' ? it : {}) as Record<string, unknown>;
        return {
          slNo: String(entry.slNo ?? idx + 1),
          description: String(entry.description ?? ''),
          bookNo: String(entry.bookNo ?? ''),
          pageNo: String(entry.pageNo ?? ''),
          unit: String(entry.unit ?? ''),
          qty: Number(entry.qty ?? 0),
          supplyUnitPrice: Number(entry.supplyUnitPrice ?? 0),
          supplyTotalAmount: Number(entry.supplyTotalAmount ?? 0),
          erectionUnitPrice: Number(entry.erectionUnitPrice ?? 0),
          erectionTotalAmount: Number(entry.erectionTotalAmount ?? 0),
          totalAmount: Number(entry.totalAmount ?? 0),
        };
      });

      await conn.query(
        `INSERT INTO project_bills (id, owner_id, work_order_id, name_of_work, contractor_name, work_order_no, gst_no, bill_no, po_no, book_no, page_no, items, sub_total, cgst_rate, cgst_amount, sgst_rate, sgst_amount, total_amount, rounded_off_total, amount_in_words)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           work_order_id = VALUES(work_order_id), name_of_work = VALUES(name_of_work),
           contractor_name = VALUES(contractor_name), work_order_no = VALUES(work_order_no),
           gst_no = VALUES(gst_no), bill_no = VALUES(bill_no), po_no = VALUES(po_no),
           book_no = VALUES(book_no), page_no = VALUES(page_no), items = VALUES(items),
           sub_total = VALUES(sub_total), cgst_rate = VALUES(cgst_rate), cgst_amount = VALUES(cgst_amount),
           sgst_rate = VALUES(sgst_rate), sgst_amount = VALUES(sgst_amount), total_amount = VALUES(total_amount),
           rounded_off_total = VALUES(rounded_off_total), amount_in_words = VALUES(amount_in_words)`,
        [
          id,
          uid,
          String(d.workOrderId ?? ''),
          String(d.nameOfWork ?? ''),
          String(d.contractorName ?? ''),
          String(d.workOrderNo ?? ''),
          String(d.gstNo ?? ''),
          String(d.billNo ?? ''),
          String(d.poNo ?? ''),
          String(d.bookNo ?? ''),
          String(d.pageNo ?? ''),
          JSON.stringify(items),
          Number(d.subTotal ?? 0),
          Number(d.cgstRate ?? 9),
          Number(d.cgstAmount ?? 0),
          Number(d.sgstRate ?? 9),
          Number(d.sgstAmount ?? 0),
          Number(d.totalAmount ?? 0),
          Number(d.roundedOffTotal ?? 0),
          String(d.amountInWords ?? ''),
        ],
      );
    }

    let totalPruned = 0;
    if (!keepDeleted) {
      if (!wsSnap.exists()) {
        await conn.query('DELETE FROM workspaces WHERE owner_id = ?', [uid]);
      }
      // Never delete existing VPS users/operators during Firebase sync — VPS-created operator accounts
      // and local passwords/2FA must stay intact even if they do not exist in Firebase workspaceMembers.
      totalPruned += await pruneStaleRows(conn, 'work_orders', 'id', uid, workOrders.map((r) => r.id));
      totalPruned += await pruneStaleRows(conn, 'purchase_orders', 'id', uid, purchaseOrders.map((r) => r.id));
      totalPruned += await pruneStaleRows(conn, 'earnest_money', 'id', uid, earnestMoney.map((r) => r.id));
      totalPruned += await pruneStaleRows(conn, 'security_deposits', 'id', uid, securityDeposits.map((r) => r.id));
      totalPruned += await pruneStaleRows(conn, 'inventory_items', 'id', uid, inventoryItems.map((r) => r.id));
      totalPruned += await pruneStaleRows(conn, 'labour_payments', 'id', uid, labourPayments.map((r) => r.id));
      totalPruned += await pruneStaleRows(conn, 'vendors', 'id', uid, vendors.map((r) => r.id));
      totalPruned += await pruneStaleRows(conn, 'vendor_transactions', 'id', uid, vendorTransactions.map((r) => r.id));
      totalPruned += await pruneStaleRows(conn, 'project_expenses', 'id', uid, projectExpenses.map((r) => r.id));
      totalPruned += await pruneStaleRows(conn, 'petty_cash_entries', 'id', uid, pettyCashEntries.map((r) => r.id));
      totalPruned += await pruneStaleRows(conn, 'gst_payments', 'id', uid, gstPayments.map((r) => r.id));
      totalPruned += await pruneStaleRows(conn, 'gst_tds_receipts', 'id', uid, gstTdsReceipts.map((r) => r.id));
      totalPruned += await pruneStaleRows(conn, 'income_tax_records', 'id', uid, incomeTaxRecords.map((r) => r.id));
      totalPruned += await pruneStaleRows(conn, 'labour_cess_records', 'id', uid, labourCessRecords.map((r) => r.id));
      totalPruned += await pruneStaleRows(conn, 'loans', 'id', uid, loans.map((r) => r.id));
      totalPruned += await pruneStaleRows(conn, 'loan_expenses', 'id', uid, loanExpenses.map((r) => r.id));
      totalPruned += await pruneStaleRows(conn, 'bank_accounts', 'id', uid, bankAccounts.map((r) => r.id));
      totalPruned += await pruneStaleRows(conn, 'bank_transactions', 'id', uid, bankTransactions.map((r) => r.id));
      totalPruned += await pruneStaleRows(conn, 'firm_documents', 'id', uid, firmDocuments.map((r) => r.id));
      totalPruned += await pruneStaleRows(
        conn,
        'firm_document_files',
        'doc_id',
        uid,
        [...firmDocuments, ...earnestMoney, ...workOrders].map((r) => r.id),
      );
      totalPruned += await pruneStaleRows(conn, 'invoices', 'id', uid, invoices.map((r) => r.id));
      totalPruned += await pruneStaleRows(conn, 'project_bills', 'id', uid, projectBills.map((r) => r.id));
    }

    await conn.commit();

    console.log('\nMigration completed cleanly! Firebase data was NOT modified or deleted.');
    console.log('Summary of records synced into MariaDB:');
    console.log(
      `  - Workspace Profile : ${wsSnap.exists() ? 1 : 0} (${customLoanClientCount} custom loan client names)`,
    );
    console.log(`  - Workspace Members : ${workspaceMembers.filter((m) => m.id !== uid).length}`);
    console.log(`  - Work Orders       : ${workOrders.length}`);
    console.log(`  - Purchase Orders   : ${purchaseOrders.length}`);
    console.log(`  - Earnest Money     : ${earnestMoney.length}`);
    console.log(`  - Security Deposits : ${securityDeposits.length}`);
    console.log(`  - Inventory Items   : ${inventoryItems.length}`);
    console.log(`  - Labour Payments   : ${labourPayments.length}`);
    console.log(`  - Vendors           : ${vendors.length}`);
    console.log(`  - Vendor Ledger Tx  : ${vendorTransactions.length}`);
    console.log(`  - Project Expenses  : ${projectExpenses.length}`);
    console.log(`  - Petty Cash        : ${pettyCashEntries.length}`);
    console.log(`  - GST Payments      : ${gstPayments.length}`);
    console.log(`  - GST TDS Receipts  : ${gstTdsReceipts.length}`);
    console.log(`  - Income Tax        : ${incomeTaxRecords.length}`);
    console.log(`  - Labour Cess       : ${labourCessRecords.length}`);
    console.log(`  - Loans             : ${loans.length}`);
    console.log(`  - Loan Expenses     : ${loanExpenses.length}`);
    console.log(`  - Bank Accounts     : ${bankAccounts.length}`);
    console.log(`  - Bank Tx / Credits : ${bankTransactions.length}`);
    console.log(
      `  - Firm Documents    : ${firmDocuments.length} (${docFiles.size} downloaded, ${skippedFileCount} skipped/unchanged)`,
    );
    console.log(`  - Tax Invoices      : ${invoices.length}`);
    console.log(`  - Project Bills     : ${projectBills.length}`);
    if (!keepDeleted) {
      console.log(`  - Deleted Rows Removed from MariaDB : ${totalPruned}`);
    }
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }

  await pool.end();
  process.exit(0);
}

main().catch((err) => {
  console.error('\nMigration failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
