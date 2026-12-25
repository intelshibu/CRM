export type CurrencyCode = 'INR' | 'USD' | 'EUR' | 'GBP';

export type WorkOrderStatus = 'Active' | 'On Hold' | 'Completed' | 'Cancelled';
export type PurchaseOrderStatus = 'Issued' | 'In Progress' | 'Fulfilled' | 'Cancelled';
export type EarnestMoneyStatus = 'Held' | 'Partially Withdrawn' | 'Withdrawn' | 'Forfeited';
export type SecurityDepositStatus = 'Held' | 'Released' | 'Forfeited';
export type CircleName = '' | 'GEC-I' | 'GEC-II';
export type PaymentMode = 'Bank Transfer' | 'IMPS' | 'UPI' | 'Cash' | 'Cheque';
export type ProjectExpensePaymentMode = PaymentMode | 'None';
export type LoanPaymentMode = PaymentMode;
export type LoanStatus = 'Pending' | 'Partially Paid' | 'Paid';
export type ProjectExpenseStatus = 'Paid' | 'Unpaid';
export type VendorTxType = 'Purchase' | 'Payment';
export type UserRole = 'Administrator' | 'Operator';

export interface WorkspaceMember {
  id: string;
  workspaceOwnerId: string;
  name: string;
  address: string;
  phone: string;
  email: string;
  role: UserRole;
  allowedClients?: string[];
  allowedBorrowers?: string[];
  photoDataUrl?: string;
  isPrimaryOwner?: boolean;
  totpEnabled?: boolean;
}

export interface WorkspaceProfile {
  id: string;
  ownerId: string;
  companyName: string;
  companyAddress: string;
  currencyCode: CurrencyCode;
  ownerPhotoDataUrl?: string;
  customLoanClientNames?: string[];
  seeded: boolean;
}

export interface WorkOrder {
  id: string;
  ownerId: string;
  workOrderNo: string;
  workOrderDate: string;
  poNumber: string;
  poDate: string;
  title: string;
  clientName: string;
  contractValue: number;
  startDate: string;
  targetDate: string;
  status: WorkOrderStatus;
  notes: string;
  fileName?: string;
  fileType?: string;
  fileSize?: number;
  hasCloudFile?: boolean;
  chunkCount?: number;
  operatorIds?: string[];
  operatorNames?: string[];
}

export interface PurchaseOrder {
  id: string;
  ownerId: string;
  workOrderId: string;
  workOrderNo: string;
  poNumber: string;
  poDate: string;
  poAmount: number;
  description: string;
  status: PurchaseOrderStatus;
  operatorIds?: string[];
  operatorNames?: string[];
}

export interface EarnestMoney {
  id: string;
  ownerId: string;
  workOrderId: string;
  workOrderNo: string;
  instrumentNo: string;
  depositedAmount: number;
  interestRate?: number;
  depositDate: string;
  withdrawnAmount: number;
  withdrawalDate: string;
  status: EarnestMoneyStatus;
  remarks: string;
  fileName?: string;
  fileType?: string;
  fileSize?: number;
  hasCloudFile?: boolean;
  chunkCount?: number;
  operatorIds?: string[];
  operatorNames?: string[];
}

export interface SecurityDeposit {
  id: string;
  ownerId: string;
  workOrderId: string;
  workOrderNo: string;
  poId: string;
  poNumber: string;
  circleName: CircleName;
  subDivisionName: string;
  commencementDate: string;
  completionDate: string;
  cbNo: string;
  cbDate: string;
  mbPageNo: string;
  totalBillValue: number;
  securityAmount: number;
  status: SecurityDepositStatus;
  remarks: string;
  operatorIds?: string[];
  operatorNames?: string[];
}

export interface InventoryItem {
  id: string;
  ownerId: string;
  sku: string;
  name: string;
  category: string;
  unit: string;
  quantity: number;
  minThreshold: number;
  unitCost: number;
  workOrderNo: string;
  lastUpdatedDate: string;
  operatorIds?: string[];
  operatorNames?: string[];
}

export interface BalancePaymentEntry {
  amount: number;
  paymentDate: string;
  voucherNo: string;
  paymentMode?: PaymentMode;
  bankAccountId?: string;
  bankAccountName?: string;
}

export interface LabourPayment {
  id: string;
  ownerId: string;
  workOrderId: string;
  workOrderNo: string;
  workerName: string;
  trade: string;
  paymentDate: string;
  daysWorked: number;
  dailyRate: number;
  deductions: number;
  totalAmount: number;
  initialPaid: number;
  balancePaidAmount: number;
  balancePaymentDate: string;
  balanceVoucherNo: string;
  balancePayments: BalancePaymentEntry[];
  netPaid: number;
  balanceAmount: number;
  paymentMode: PaymentMode;
  bankAccountId?: string;
  bankAccountName?: string;
  voucherNo: string;
  operatorIds?: string[];
  operatorNames?: string[];
}

export interface Vendor {
  id: string;
  ownerId: string;
  vendorName: string;
  contactPerson: string;
  phone: string;
  category: string;
  gstOrTaxId: string;
  openingBalance: number;
  operatorIds?: string[];
  operatorNames?: string[];
}

export interface VendorTransaction {
  id: string;
  ownerId: string;
  vendorId: string;
  vendorName: string;
  workOrderNo: string;
  txType: VendorTxType;
  txDate: string;
  amount: number;
  baseAmount: number;
  gstAmount: number;
  referenceNo: string;
  paymentMode: string;
  bankAccountId?: string;
  bankAccountName?: string;
  projectExpenseId?: string;
  description: string;
  operatorIds?: string[];
  operatorNames?: string[];
}

export interface VendorBalanceSummary {
  vendor: Vendor;
  totalBasePurchased: number;
  totalGstAmount: number;
  totalPurchased: number;
  totalPaid: number;
  remainingBalance: number;
  lastTxDate: string | null;
  transactionCount: number;
}

export interface GstPayment {
  id: string;
  ownerId: string;
  workOrderId: string;
  workOrderNo: string;
  paymentDate: string;
  amount: number;
  paymentMode: PaymentMode;
  bankAccountId?: string;
  bankAccountName?: string;
  challanNo: string;
  remarks: string;
  operatorIds?: string[];
  operatorNames?: string[];
}

export interface GstTdsReceipt {
  id: string;
  ownerId: string;
  workOrderId: string;
  workOrderNo: string;
  invoiceId: string;
  invoiceNo: string;
  receivedDate: string;
  cgstTdsAmount: number;
  sgstTdsAmount: number;
  amount: number;
  portalReferenceNo: string;
  remarks: string;
  operatorIds?: string[];
  operatorNames?: string[];
}

export type IncomeTaxRecordType =
  | 'TDS Deducted (Invoice)'
  | 'Challan / Advance Tax'
  | 'Self-Assessment Tax'
  | 'Refund Received';

export interface IncomeTaxRecord {
  id: string;
  ownerId: string;
  workOrderId: string;
  workOrderNo: string;
  recordDate: string;
  recordType: IncomeTaxRecordType;
  financialYear: string;
  challanOrCertNo: string;
  panOrTan: string;
  taxableValue: number;
  amount: number;
  paymentMode: PaymentMode;
  bankAccountId?: string;
  bankAccountName?: string;
  remarks: string;
  operatorIds?: string[];
  operatorNames?: string[];
}

export type LabourCessRecordType =
  | 'Cess Deducted (Invoice)'
  | 'Challan / Dept Deposit'
  | 'Adjustment / Refund';

export interface LabourCessRecord {
  id: string;
  ownerId: string;
  workOrderId: string;
  workOrderNo: string;
  recordDate: string;
  recordType: LabourCessRecordType;
  financialYear: string;
  challanOrRefNo: string;
  departmentName: string;
  grossBillValue: number;
  amount: number;
  paymentMode: PaymentMode;
  bankAccountId?: string;
  bankAccountName?: string;
  remarks: string;
  operatorIds?: string[];
  operatorNames?: string[];
}

export interface ProjectExpenseVendorAllocation {
  vendorId: string;
  vendorName: string;
  amount: number;
}

export interface ProjectExpense {
  id: string;
  ownerId: string;
  workOrderId: string;
  workOrderNo: string;
  expenseDate: string;
  category: string;
  title: string;
  paidTo: string;
  amount: number;
  paymentMode: ProjectExpensePaymentMode;
  bankAccountId?: string;
  bankAccountName?: string;
  loanId?: string;
  borrowerName?: string;
  vendorAllocations?: ProjectExpenseVendorAllocation[];
  status: ProjectExpenseStatus;
  voucherNo: string;
  remarks: string;
  operatorIds?: string[];
  operatorNames?: string[];
}

export type PettyCashEntryType = 'Cash In' | 'Cash Out';

export interface PettyCashEntry {
  id: string;
  ownerId: string;
  entryDate: string;
  entryType: PettyCashEntryType;
  category: string;
  title: string;
  partyName: string;
  amount: number;
  voucherNo: string;
  bankAccountId?: string;
  bankAccountName?: string;
  loanId?: string;
  borrowerName?: string;
  operatorId?: string;
  operatorName?: string;
  operatorIds?: string[];
  operatorNames?: string[];
  remarks: string;
}

export interface LoanRepaymentEntry {
  amount: number;
  paidDate: string;
  paymentMode: PaymentMode;
  bankAccountId?: string;
  bankAccountName?: string;
}

export interface Loan {
  id: string;
  ownerId: string;
  borrowerName: string;
  loanAmount: number;
  loanDate: string;
  customFieldLabel: string;
  customFieldValue: string;
  paidAmount: number;
  paidDate: string;
  paymentMode: LoanPaymentMode;
  bankAccountId?: string;
  bankAccountName?: string;
  repayments: LoanRepaymentEntry[];
  paymentDetails: string;
  status: LoanStatus;
  operatorIds?: string[];
  operatorNames?: string[];
}

export type LoanExpenseType =
  | 'Transportation'
  | 'Material Purchase'
  | 'Vehicle Fare'
  | 'Hydra Fare'
  | 'Labour Payment'
  | 'EMD'
  | 'Fuel'
  | 'Food'
  | 'Personal Expenses'
  | 'EMI'
  | 'Estamp'
  | 'Affidavit'
  | 'Notary'
  | 'Official Expense'
  | 'Treasury Challan'
  | 'Misc Exp';

export type LoanExpenseStatus = 'Paid' | 'Unpaid';

export interface LoanExpense {
  id: string;
  ownerId: string;
  loanId: string;
  borrowerName: string;
  workOrderId: string;
  workOrderNo: string;
  clientName: string;
  expenseDate: string;
  expenseType: LoanExpenseType;
  title?: string;
  paidTo?: string;
  projectExpenseId?: string;
  vendorId?: string;
  vendorName?: string;
  status?: LoanExpenseStatus;
  amount: number;
  paymentMode: PaymentMode;
  bankAccountId?: string;
  bankAccountName?: string;
  remarks: string;
}

export type BankAccountType = 'Current' | 'Savings' | 'Overdraft' | 'Cash Credit' | 'Other';
export type BankAccountStatus = 'Active' | 'Inactive';

export interface BankAccount {
  id: string;
  ownerId: string;
  bankName: string;
  accountHolderName: string;
  accountNumber: string;
  ifscCode: string;
  branchName: string;
  accountType: BankAccountType;
  openingBalance: number;
  upiId: string;
  status: BankAccountStatus;
  remarks: string;
}

export type BankTxType = 'Credit' | 'Debit';

export interface BankTransaction {
  id: string;
  ownerId: string;
  bankAccountId: string;
  bankAccountName: string;
  txDate: string;
  txType: BankTxType;
  amount: number;
  paymentMode: PaymentMode;
  referenceNo: string;
  description: string;
  balanceAfter: number;
  operatorIds?: string[];
  operatorNames?: string[];
}

export interface FirmDocument {
  id: string;
  ownerId: string;
  documentType: string;
  documentTitle: string;
  documentNumber: string;
  issuingAuthority: string;
  issueDate: string;
  expiryDate: string;
  fileName: string;
  fileType: string;
  fileSize: number;
  hasLocalFile: boolean;
  hasCloudFile: boolean;
  chunkCount: number;
  remarks: string;
}

export type InvoiceStatus = 'Draft' | 'Issued' | 'Paid' | 'Cancelled';
export type InvoiceGstHoldStatus = 'None' | 'Held' | 'Released';

export interface InvoiceItem {
  description: string;
  sac: string;
  taxableAmount: number;
  cgstRate: number;
  cgstAmount: number;
  sgstRate: number;
  sgstAmount: number;
  lineTotal: number;
}

export interface Invoice {
  id: string;
  ownerId: string;
  workOrderId: string;
  workOrderNo: string;
  invoiceNo: string;
  invoiceDate: string;
  supplierName: string;
  supplierAddress: string;
  supplierGstin: string;
  supplierPan: string;
  supplierState: string;
  supplierStateCode: string;
  supplierContact: string;
  billedToName: string;
  billedToAddress: string;
  billedToGstin: string;
  billedToPan: string;
  buyersOrderNo: string;
  buyersOrderDate: string;
  mbNo: string;
  pageNo: string;
  receiptVoucherNo: string;
  receiptVoucherDate: string;
  dateOfCompletion: string;
  poNo: string;
  poDate: string;
  items: InvoiceItem[];
  totalTaxableAmount: number;
  totalCgstAmount: number;
  totalSgstAmount: number;
  totalInvoiceValue: number;
  roundedOffTotal: number;
  amountInWords: string;
  bankName: string;
  bankAccountNo: string;
  bankIfsc: string;
  jurisdictionNote: string;
  certificationNote: string;
  status: InvoiceStatus;
  gstHoldStatus?: InvoiceGstHoldStatus;
  gstHoldAmount?: number;
  gstReleasedDate?: string;
  gstReleasedBankAccountId?: string;
  gstReleasedBankName?: string;
  operatorIds?: string[];
  operatorNames?: string[];
}

export interface ProjectBillItem {
  slNo: string;
  description: string;
  bookNo: string;
  pageNo: string;
  unit: string;
  qty: number;
  supplyUnitPrice: number;
  supplyTotalAmount: number;
  erectionUnitPrice: number;
  erectionTotalAmount: number;
  totalAmount: number;
}

export interface ProjectBill {
  id: string;
  ownerId: string;
  workOrderId: string;
  nameOfWork: string;
  contractorName: string;
  workOrderNo: string;
  gstNo: string;
  billNo: string;
  poNo: string;
  bookNo: string;
  pageNo: string;
  items: ProjectBillItem[];
  subTotal: number;
  cgstRate: number;
  cgstAmount: number;
  sgstRate: number;
  sgstAmount: number;
  totalAmount: number;
  roundedOffTotal: number;
  amountInWords: string;
}

export interface BankAccountExportRow {
  bankName: string;
  branchName: string;
  accountHolderName: string;
  accountNumber: string;
  ifscCode: string;
  accountType: BankAccountType;
  upiId: string;
  status: BankAccountStatus;
  balance: number;
  remarks: string;
}

export interface BankStatementExportRow {
  date: string;
  bankAccountName: string;
  source: string;
  particulars: string;
  clientName?: string;
  paymentMode: string;
  referenceNo: string;
  txType: BankTxType;
  amount: number;
  balanceAfter?: number;
  operatorNames?: string[];
}

