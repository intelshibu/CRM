import type {
  BankAccount,
  BankTransaction,
  EarnestMoney,
  FirmDocument,
  GstPayment,
  GstTdsReceipt,
  IncomeTaxRecord,
  InventoryItem,
  Invoice,
  LabourCessRecord,
  LabourPayment,
  Loan,
  LoanExpense,
  PettyCashEntry,
  ProjectBill,
  ProjectExpense,
  PurchaseOrder,
  SecurityDeposit,
  Vendor,
  VendorTransaction,
  WorkOrder,
  WorkspaceProfile,
} from './domain';

export interface FirmDocumentBackupFile {
  docId: string;
  fileName: string;
  fileType: string;
  fileSize: number;
  base64Data: string;
}

export interface ErpBackupPayload {
  format: 'shiv-erp-backup';
  version: 1;
  exportedAt: string;
  sourceBackend: 'mariadb' | 'firebase';
  workspace: WorkspaceProfile | null;
  workOrders: WorkOrder[];
  purchaseOrders: PurchaseOrder[];
  earnestMoney: EarnestMoney[];
  securityDeposits: SecurityDeposit[];
  inventoryItems: InventoryItem[];
  labourPayments: LabourPayment[];
  vendors: Vendor[];
  vendorTransactions: VendorTransaction[];
  gstPayments: GstPayment[];
  gstTdsReceipts?: GstTdsReceipt[];
  incomeTaxRecords?: IncomeTaxRecord[];
  labourCessRecords?: LabourCessRecord[];
  projectExpenses: ProjectExpense[];
  pettyCashEntries?: PettyCashEntry[];
  loans: Loan[];
  loanExpenses?: LoanExpense[];
  bankAccounts?: BankAccount[];
  bankTransactions?: BankTransaction[];
  firmDocuments: FirmDocument[];
  invoices: Invoice[];
  projectBills?: ProjectBill[];
  firmDocumentFiles: FirmDocumentBackupFile[];
}

export type RestoreMode = 'merge' | 'replace';

export interface BackupSummaryCounts {
  workOrders: number;
  purchaseOrders: number;
  earnestMoney: number;
  securityDeposits: number;
  inventoryItems: number;
  labourPayments: number;
  vendors: number;
  vendorTransactions: number;
  gstPayments: number;
  gstTdsReceipts?: number;
  incomeTaxRecords?: number;
  labourCessRecords?: number;
  projectExpenses: number;
  pettyCashEntries?: number;
  loans: number;
  loanExpenses?: number;
  bankAccounts?: number;
  bankTransactions?: number;
  firmDocuments: number;
  invoices: number;
  projectBills?: number;
  firmDocumentFiles: number;
}
