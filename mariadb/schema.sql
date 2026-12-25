-- Shiv Enterprise ERP — MariaDB Schema
-- Safe to run multiple times (idempotent CREATE TABLE IF NOT EXISTS)
-- Target database engine: MariaDB 10.6+ / 11.x (Ubuntu 26 default)

SET NAMES utf8mb4;
SET time_zone = '+00:00';

CREATE TABLE IF NOT EXISTS users (
  id VARCHAR(128) NOT NULL PRIMARY KEY,
  workspace_owner_id VARCHAR(128) NOT NULL DEFAULT '',
  email VARCHAR(255) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  full_name VARCHAR(120) NOT NULL DEFAULT '',
  address VARCHAR(240) NOT NULL DEFAULT '',
  phone VARCHAR(32) NOT NULL DEFAULT '',
  role VARCHAR(24) NOT NULL DEFAULT 'Administrator',
  allowed_clients TEXT NULL,
  allowed_borrowers TEXT NULL,
  email_verified TINYINT(1) NOT NULL DEFAULT 1,
  totp_enabled TINYINT(1) NOT NULL DEFAULT 0,
  totp_secret VARCHAR(128) NOT NULL DEFAULT '',
  totp_pending_secret VARCHAR(128) NOT NULL DEFAULT '',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_users_workspace_owner (workspace_owner_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS workspaces (
  id VARCHAR(128) NOT NULL PRIMARY KEY,
  owner_id VARCHAR(128) NOT NULL,
  company_name VARCHAR(120) NOT NULL,
  company_address VARCHAR(240) NOT NULL DEFAULT '',
  currency_code VARCHAR(8) NOT NULL DEFAULT 'INR',
  seeded TINYINT(1) NOT NULL DEFAULT 0,
  custom_loan_client_names LONGTEXT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_workspaces_owner (owner_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS work_orders (
  id VARCHAR(128) NOT NULL PRIMARY KEY,
  owner_id VARCHAR(128) NOT NULL,
  work_order_no VARCHAR(64) NOT NULL,
  work_order_date VARCHAR(10) NOT NULL DEFAULT '',
  po_number VARCHAR(64) NOT NULL DEFAULT '',
  po_date VARCHAR(10) NOT NULL DEFAULT '',
  title VARCHAR(1000) NOT NULL,
  client_name VARCHAR(120) NOT NULL,
  contract_value DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  start_date VARCHAR(10) NOT NULL DEFAULT '',
  target_date VARCHAR(10) NOT NULL DEFAULT '',
  status VARCHAR(32) NOT NULL DEFAULT 'Active',
  notes VARCHAR(500) NOT NULL DEFAULT '',
  operator_ids LONGTEXT NULL,
  operator_names LONGTEXT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_work_orders_owner (owner_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS purchase_orders (
  id VARCHAR(128) NOT NULL PRIMARY KEY,
  owner_id VARCHAR(128) NOT NULL,
  work_order_id VARCHAR(128) NOT NULL DEFAULT '',
  work_order_no VARCHAR(64) NOT NULL,
  po_number VARCHAR(64) NOT NULL,
  po_date VARCHAR(10) NOT NULL DEFAULT '',
  po_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  description VARCHAR(300) NOT NULL DEFAULT '',
  status VARCHAR(32) NOT NULL DEFAULT 'Issued',
  operator_ids LONGTEXT NULL,
  operator_names LONGTEXT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_purchase_orders_owner (owner_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS earnest_money (
  id VARCHAR(128) NOT NULL PRIMARY KEY,
  owner_id VARCHAR(128) NOT NULL,
  work_order_id VARCHAR(128) NOT NULL DEFAULT '',
  work_order_no VARCHAR(64) NOT NULL,
  instrument_no VARCHAR(64) NOT NULL,
  deposited_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  deposit_date VARCHAR(10) NOT NULL DEFAULT '',
  withdrawn_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  withdrawal_date VARCHAR(10) NOT NULL DEFAULT '',
  status VARCHAR(32) NOT NULL DEFAULT 'Held',
  remarks VARCHAR(300) NOT NULL DEFAULT '',
  operator_ids LONGTEXT NULL,
  operator_names LONGTEXT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_earnest_money_owner (owner_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS security_deposits (
  id VARCHAR(128) NOT NULL PRIMARY KEY,
  owner_id VARCHAR(128) NOT NULL,
  work_order_id VARCHAR(128) NOT NULL DEFAULT '',
  work_order_no VARCHAR(64) NOT NULL DEFAULT '',
  po_id VARCHAR(128) NOT NULL DEFAULT '',
  po_number VARCHAR(64) NOT NULL DEFAULT '',
  circle_name VARCHAR(16) NOT NULL DEFAULT '',
  sub_division_name VARCHAR(160) NOT NULL DEFAULT '',
  commencement_date VARCHAR(10) NOT NULL DEFAULT '',
  completion_date VARCHAR(10) NOT NULL DEFAULT '',
  cb_no VARCHAR(64) NOT NULL DEFAULT '',
  cb_date VARCHAR(10) NOT NULL DEFAULT '',
  mb_page_no VARCHAR(64) NOT NULL DEFAULT '',
  total_bill_value DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  security_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  status VARCHAR(32) NOT NULL DEFAULT 'Held',
  remarks VARCHAR(300) NOT NULL DEFAULT '',
  operator_ids LONGTEXT NULL,
  operator_names LONGTEXT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_security_deposits_owner (owner_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS inventory_items (
  id VARCHAR(128) NOT NULL PRIMARY KEY,
  owner_id VARCHAR(128) NOT NULL,
  sku VARCHAR(48) NOT NULL,
  name VARCHAR(120) NOT NULL,
  category VARCHAR(64) NOT NULL,
  unit VARCHAR(24) NOT NULL,
  quantity DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  min_threshold DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  unit_cost DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  work_order_no VARCHAR(64) NOT NULL DEFAULT '',
  last_updated_date VARCHAR(10) NOT NULL DEFAULT '',
  operator_ids LONGTEXT NULL,
  operator_names LONGTEXT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_inventory_items_owner (owner_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS labour_payments (
  id VARCHAR(128) NOT NULL PRIMARY KEY,
  owner_id VARCHAR(128) NOT NULL,
  work_order_id VARCHAR(128) NOT NULL DEFAULT '',
  work_order_no VARCHAR(64) NOT NULL,
  worker_name VARCHAR(120) NOT NULL,
  trade VARCHAR(64) NOT NULL,
  payment_date VARCHAR(10) NOT NULL DEFAULT '',
  days_worked DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  daily_rate DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  deductions DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  total_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  initial_paid DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  balance_paid_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  balance_payment_date VARCHAR(10) NOT NULL DEFAULT '',
  balance_voucher_no VARCHAR(64) NOT NULL DEFAULT '',
  balance_payments LONGTEXT NOT NULL,
  net_paid DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  balance_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  payment_mode VARCHAR(32) NOT NULL DEFAULT 'Bank Transfer',
  bank_account_id VARCHAR(128) NOT NULL DEFAULT '',
  bank_account_name VARCHAR(160) NOT NULL DEFAULT '',
  voucher_no VARCHAR(64) NOT NULL DEFAULT '',
  operator_ids LONGTEXT NULL,
  operator_names LONGTEXT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_labour_payments_owner (owner_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS vendors (
  id VARCHAR(128) NOT NULL PRIMARY KEY,
  owner_id VARCHAR(128) NOT NULL,
  vendor_name VARCHAR(120) NOT NULL,
  contact_person VARCHAR(100) NOT NULL DEFAULT '',
  phone VARCHAR(32) NOT NULL DEFAULT '',
  category VARCHAR(64) NOT NULL,
  gst_or_tax_id VARCHAR(48) NOT NULL DEFAULT '',
  opening_balance DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  operator_ids LONGTEXT NULL,
  operator_names LONGTEXT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_vendors_owner (owner_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS vendor_transactions (
  id VARCHAR(128) NOT NULL PRIMARY KEY,
  owner_id VARCHAR(128) NOT NULL,
  vendor_id VARCHAR(128) NOT NULL,
  vendor_name VARCHAR(120) NOT NULL,
  work_order_no VARCHAR(64) NOT NULL DEFAULT '',
  tx_type VARCHAR(16) NOT NULL,
  tx_date VARCHAR(10) NOT NULL DEFAULT '',
  amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  base_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  gst_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  reference_no VARCHAR(64) NOT NULL,
  payment_mode VARCHAR(32) NOT NULL DEFAULT 'Credit',
  bank_account_id VARCHAR(128) NOT NULL DEFAULT '',
  bank_account_name VARCHAR(160) NOT NULL DEFAULT '',
  project_expense_id VARCHAR(128) NOT NULL DEFAULT '',
  description VARCHAR(300) NOT NULL DEFAULT '',
  operator_ids LONGTEXT NULL,
  operator_names LONGTEXT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_vendor_tx_owner (owner_id),
  INDEX idx_vendor_tx_vendor (vendor_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS project_expenses (
  id VARCHAR(128) NOT NULL PRIMARY KEY,
  owner_id VARCHAR(128) NOT NULL,
  work_order_id VARCHAR(128) NOT NULL DEFAULT '',
  work_order_no VARCHAR(64) NOT NULL DEFAULT '',
  expense_date VARCHAR(10) NOT NULL DEFAULT '',
  category VARCHAR(64) NOT NULL,
  title VARCHAR(160) NOT NULL,
  paid_to VARCHAR(120) NOT NULL DEFAULT '',
  amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  payment_mode VARCHAR(32) NOT NULL DEFAULT 'Bank Transfer',
  bank_account_id VARCHAR(128) NOT NULL DEFAULT '',
  bank_account_name VARCHAR(160) NOT NULL DEFAULT '',
  loan_id VARCHAR(128) NOT NULL DEFAULT '',
  borrower_name VARCHAR(120) NOT NULL DEFAULT '',
  vendor_allocations LONGTEXT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'Paid',
  voucher_no VARCHAR(64) NOT NULL DEFAULT '',
  remarks VARCHAR(300) NOT NULL DEFAULT '',
  operator_ids LONGTEXT NULL,
  operator_names LONGTEXT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_project_expenses_owner (owner_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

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
  operator_id VARCHAR(128) NOT NULL DEFAULT '',
  operator_name VARCHAR(120) NOT NULL DEFAULT '',
  operator_ids LONGTEXT NULL,
  operator_names LONGTEXT NULL,
  remarks VARCHAR(300) NOT NULL DEFAULT '',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_petty_cash_owner (owner_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS gst_payments (
  id VARCHAR(128) NOT NULL PRIMARY KEY,
  owner_id VARCHAR(128) NOT NULL,
  work_order_id VARCHAR(128) NOT NULL DEFAULT '',
  work_order_no VARCHAR(64) NOT NULL DEFAULT '',
  payment_date VARCHAR(10) NOT NULL DEFAULT '',
  amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  payment_mode VARCHAR(32) NOT NULL DEFAULT 'Bank Transfer',
  bank_account_id VARCHAR(128) NOT NULL DEFAULT '',
  bank_account_name VARCHAR(160) NOT NULL DEFAULT '',
  challan_no VARCHAR(64) NOT NULL,
  remarks VARCHAR(300) NOT NULL DEFAULT '',
  operator_ids LONGTEXT NULL,
  operator_names LONGTEXT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_gst_payments_owner (owner_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS loans (
  id VARCHAR(128) NOT NULL PRIMARY KEY,
  owner_id VARCHAR(128) NOT NULL,
  borrower_name VARCHAR(120) NOT NULL,
  loan_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  loan_date VARCHAR(10) NOT NULL DEFAULT '',
  custom_field_label VARCHAR(64) NOT NULL DEFAULT '',
  custom_field_value VARCHAR(200) NOT NULL DEFAULT '',
  paid_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  paid_date VARCHAR(10) NOT NULL DEFAULT '',
  payment_mode VARCHAR(32) NOT NULL DEFAULT 'Bank Transfer',
  bank_account_id VARCHAR(128) NOT NULL DEFAULT '',
  bank_account_name VARCHAR(160) NOT NULL DEFAULT '',
  repayments LONGTEXT NOT NULL,
  payment_details VARCHAR(300) NOT NULL DEFAULT '',
  status VARCHAR(32) NOT NULL DEFAULT 'Pending',
  operator_ids LONGTEXT NULL,
  operator_names LONGTEXT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_loans_owner (owner_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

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
  bank_account_id VARCHAR(128) NOT NULL DEFAULT '',
  bank_account_name VARCHAR(160) NOT NULL DEFAULT '',
  remarks VARCHAR(300) NOT NULL DEFAULT '',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_loan_expenses_owner (owner_id),
  INDEX idx_loan_expenses_loan (loan_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS firm_documents (
  id VARCHAR(128) NOT NULL PRIMARY KEY,
  owner_id VARCHAR(128) NOT NULL,
  document_type VARCHAR(80) NOT NULL,
  document_title VARCHAR(120) NOT NULL DEFAULT '',
  document_number VARCHAR(80) NOT NULL,
  issuing_authority VARCHAR(120) NOT NULL DEFAULT '',
  issue_date VARCHAR(10) NOT NULL DEFAULT '',
  expiry_date VARCHAR(10) NOT NULL DEFAULT '',
  file_name VARCHAR(200) NOT NULL DEFAULT '',
  file_type VARCHAR(100) NOT NULL DEFAULT 'application/pdf',
  file_size BIGINT NOT NULL DEFAULT 0,
  has_local_file TINYINT(1) NOT NULL DEFAULT 0,
  has_cloud_file TINYINT(1) NOT NULL DEFAULT 0,
  chunk_count INT NOT NULL DEFAULT 0,
  remarks VARCHAR(300) NOT NULL DEFAULT '',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_firm_documents_owner (owner_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS firm_document_files (
  doc_id VARCHAR(128) NOT NULL PRIMARY KEY,
  owner_id VARCHAR(128) NOT NULL,
  file_name VARCHAR(255) NOT NULL DEFAULT '',
  file_type VARCHAR(120) NOT NULL DEFAULT 'application/octet-stream',
  file_size BIGINT NOT NULL DEFAULT 0,
  file_data LONGBLOB NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_firm_doc_files_owner (owner_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS invoices (
  id VARCHAR(128) NOT NULL PRIMARY KEY,
  owner_id VARCHAR(128) NOT NULL,
  work_order_id VARCHAR(128) NOT NULL DEFAULT '',
  work_order_no VARCHAR(64) NOT NULL DEFAULT '',
  invoice_no VARCHAR(64) NOT NULL,
  invoice_date VARCHAR(10) NOT NULL DEFAULT '',
  supplier_name VARCHAR(160) NOT NULL,
  supplier_address VARCHAR(300) NOT NULL DEFAULT '',
  supplier_gstin VARCHAR(32) NOT NULL DEFAULT '',
  supplier_pan VARCHAR(20) NOT NULL DEFAULT '',
  supplier_state VARCHAR(64) NOT NULL DEFAULT '',
  supplier_state_code VARCHAR(8) NOT NULL DEFAULT '',
  supplier_contact VARCHAR(32) NOT NULL DEFAULT '',
  billed_to_name VARCHAR(200) NOT NULL,
  billed_to_address VARCHAR(400) NOT NULL DEFAULT '',
  billed_to_gstin VARCHAR(32) NOT NULL DEFAULT '',
  billed_to_pan VARCHAR(20) NOT NULL DEFAULT '',
  buyers_order_no VARCHAR(120) NOT NULL DEFAULT '',
  buyers_order_date VARCHAR(10) NOT NULL DEFAULT '',
  mb_no VARCHAR(64) NOT NULL DEFAULT '',
  page_no VARCHAR(64) NOT NULL DEFAULT '',
  receipt_voucher_no VARCHAR(64) NOT NULL DEFAULT '',
  receipt_voucher_date VARCHAR(10) NOT NULL DEFAULT '',
  date_of_completion VARCHAR(10) NOT NULL DEFAULT '',
  po_no VARCHAR(64) NOT NULL DEFAULT '',
  po_date VARCHAR(10) NOT NULL DEFAULT '',
  items LONGTEXT NOT NULL,
  total_taxable_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  total_cgst_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  total_sgst_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  total_invoice_value DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  rounded_off_total DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  amount_in_words VARCHAR(300) NOT NULL DEFAULT '',
  bank_name VARCHAR(120) NOT NULL DEFAULT '',
  bank_account_no VARCHAR(48) NOT NULL DEFAULT '',
  bank_ifsc VARCHAR(20) NOT NULL DEFAULT '',
  jurisdiction_note VARCHAR(200) NOT NULL DEFAULT '',
  certification_note VARCHAR(240) NOT NULL DEFAULT '',
  status VARCHAR(32) NOT NULL DEFAULT 'Draft',
  gst_hold_status VARCHAR(16) NOT NULL DEFAULT 'None',
  gst_hold_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  gst_released_date VARCHAR(10) NOT NULL DEFAULT '',
  gst_released_bank_account_id VARCHAR(128) NOT NULL DEFAULT '',
  gst_released_bank_name VARCHAR(160) NOT NULL DEFAULT '',
  operator_ids LONGTEXT NULL,
  operator_names LONGTEXT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_invoices_owner (owner_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id VARCHAR(128) NOT NULL PRIMARY KEY,
  user_id VARCHAR(128) NOT NULL,
  token_hash VARCHAR(64) NOT NULL UNIQUE,
  expires_at BIGINT NOT NULL,
  used TINYINT(1) NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_prt_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sd_reminder_emails (
  sd_id VARCHAR(128) NOT NULL,
  due_date VARCHAR(10) NOT NULL,
  recipient_email VARCHAR(255) NOT NULL,
  sent_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (sd_id, due_date),
  INDEX idx_sd_rem_sent (sent_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

