export type CurrencyCode = 'INR' | 'USD' | 'EUR' | 'GBP';

export type WorkOrderStatus = 'Active' | 'On Hold' | 'Completed' | 'Cancelled';
export type PurchaseOrderStatus = 'Issued' | 'In Progress' | 'Fulfilled' | 'Cancelled';
export type EarnestMoneyStatus = 'Held' | 'Partially Withdrawn' | 'Withdrawn' | 'Forfeited';
export type SecurityDepositStatus = 'Held' | 'Partially Withdrawn' | 'Withdrawn' | 'Forfeited';
export type SecurityDepositType = 'Bank Guarantee' | 'FDR' | 'Demand Draft' | 'Bill Retention' | 'Cash / NEFT';
export type PaymentMode = 'Bank Transfer' | 'UPI' | 'Cash' | 'Cheque';
export type LoanPaymentMode = PaymentMode;
export type LoanStatus = 'Pending' | 'Partially Paid' | 'Paid';
export type VendorTxType = 'Purchase' | 'Payment';

export interface WorkspaceProfile {
  id: string;
  ownerId: string;
  companyName: string;
  companyAddress: string;
  currencyCode: CurrencyCode;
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
}

export interface EarnestMoney {
  id: string;
  ownerId: string;
  workOrderId: string;
  workOrderNo: string;
  instrumentNo: string;
  depositedAmount: number;
  depositDate: string;
  withdrawnAmount: number;
  withdrawalDate: string;
  status: EarnestMoneyStatus;
  remarks: string;
}

export interface SecurityDeposit {
  id: string;
  ownerId: string;
  workOrderId: string;
  workOrderNo: string;
  poId: string;
  poNumber: string;
  instrumentNo: string;
  depositType: SecurityDepositType;
  depositedAmount: number;
  depositDate: string;
  withdrawnAmount: number;
  withdrawalDate: string;
  maturityDate: string;
  status: SecurityDepositStatus;
  remarks: string;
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
}

export interface BalancePaymentEntry {
  amount: number;
  paymentDate: string;
  voucherNo: string;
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
  voucherNo: string;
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
  referenceNo: string;
  paymentMode: string;
  description: string;
}

export interface VendorBalanceSummary {
  vendor: Vendor;
  totalPurchased: number;
  totalPaid: number;
  remainingBalance: number;
  lastTxDate: string | null;
  transactionCount: number;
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
  paymentMode: PaymentMode;
  voucherNo: string;
  remarks: string;
}

export interface LoanRepaymentEntry {
  amount: number;
  paidDate: string;
  paymentMode: PaymentMode;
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
  repayments: LoanRepaymentEntry[];
  paymentDetails: string;
  status: LoanStatus;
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
  remarks: string;
}
