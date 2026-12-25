import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  limit,
} from 'firebase/firestore';
import { useEffect, useState } from 'react';
import { assertAdminAccess } from './authSession';
import { IS_MARIADB_MODE } from './backendConfig';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import {
  adjustInventoryQuantityMaria,
  attachEarnestMoneyFileMaria,
  attachWorkOrderFileMaria,
  createBankAccountMaria,
  createBankTransactionMaria,
  createEarnestMoneyMaria,
  createFirmDocumentMaria,
  createGstPaymentMaria,
  createGstTdsReceiptMaria,
  createIncomeTaxRecordMaria,
  createInventoryItemMaria,
  createInvoiceMaria,
  createLabourCessRecordMaria,
  createLabourPaymentMaria,
  createLoanExpenseMaria,
  createLoanMaria,
  createPettyCashEntryMaria,
  createProjectBillMaria,
  createProjectExpenseMaria,
  createPurchaseOrderMaria,
  createSecurityDepositMaria,
  createVendorMaria,
  createVendorTransactionMaria,
  createWorkOrderMaria,
  deleteBankAccountMaria,
  deleteBankTransactionMaria,
  deleteEarnestMoneyMaria,
  deleteFirmDocumentMaria,
  deleteGstPaymentMaria,
  deleteGstTdsReceiptMaria,
  deleteIncomeTaxRecordMaria,
  deleteInventoryItemMaria,
  deleteInvoiceMaria,
  deleteLabourCessRecordMaria,
  deleteLabourPaymentMaria,
  deleteLoanExpenseMaria,
  deleteLoanMaria,
  deletePettyCashEntryMaria,
  deleteProjectBillMaria,
  deleteProjectExpenseMaria,
  deletePurchaseOrderMaria,
  deleteSecurityDepositMaria,
  deleteVendorMaria,
  deleteVendorTransactionMaria,
  deleteWorkOrderMaria,
  downloadDocumentFromMaria,
  downloadEarnestMoneyFileFromMaria,
  downloadWorkOrderFileFromMaria,
  recordEarnestWithdrawalMaria,
  recordLoanPaymentMaria,
  releaseInvoiceGstMaria,
  seedSampleOperationsDataMaria,
  syncLocalDocumentToMaria,
  updateBankAccountMaria,
  updateCustomLoanClientNamesMaria,
  updateFirmDocumentMaria,
  updateGstPaymentMaria,
  updateGstTdsReceiptMaria,
  updateIncomeTaxRecordMaria,
  updateInventoryItemMaria,
  updateInvoiceMaria,
  updateInvoiceStatusMaria,
  updateLabourCessRecordMaria,
  updateLabourPaymentMaria,
  updateLoanExpenseMaria,
  updateLoanMaria,
  updatePettyCashEntryMaria,
  updateProjectBillMaria,
  updateProjectExpenseMaria,
  updatePurchaseOrderMaria,
  updatePurchaseOrderStatusMaria,
  updateRecordOperatorsMaria,
  updateSecurityDepositMaria,
  updateSecurityDepositStatusMaria,
  updateVendorMaria,
  updateVendorTransactionMaria,
  updateWorkOrderMaria,
  updateWorkOrderStatusMaria,
  upsertWorkspaceProfileMaria,
  useMariaOperationsData,
} from './mariadbService';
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
} from './validation';
import {
  base64ChunksToBlob,
  blobToBase64Chunks,
  deleteDocumentFile,
  getDocumentFile,
  saveDocumentBlob,
  saveDocumentFile,
} from './documentStorage';
import { isValidPhotoDataUrl } from './avatarImage';
import { numberToIndianRupeesWords, todayIsoDate } from './format';
import { coerceCircleName } from './sdReminder';
import {
  normalizeBankTxOperatorIds,
  normalizeBankTxOperatorNames,
  normalizeCustomLoanClientNames,
  normalizeOperatorIds,
  normalizeOperatorNames,
} from './clientAccess';

function buildOperatorFields(input: { operatorIds?: string[]; operatorNames?: string[] }) {
  const operatorIds = normalizeOperatorIds(input.operatorIds);
  const operatorNames =
    operatorIds.length > 0 ? normalizeOperatorNames(input.operatorNames) : [];
  return { operatorIds, operatorNames };
}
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
  Vendor,
  VendorTransaction,
  VendorTxType,
  WorkOrder,
  WorkOrderStatus,
  WorkspaceProfile,
} from '../types/domain';

function coerceProjectExpensePaymentMode(val: unknown): ProjectExpensePaymentMode {
  return BLUEPRINT_LIMITS.ProjectExpense.paymentModes.includes(val as ProjectExpensePaymentMode)
    ? (val as ProjectExpensePaymentMode)
    : 'Bank Transfer';
}

function makeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now()}_${rand}`;
}

export interface OperationsState {
  loading: boolean;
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
  gstTdsReceipts: GstTdsReceipt[];
  incomeTaxRecords: IncomeTaxRecord[];
  labourCessRecords: LabourCessRecord[];
  projectExpenses: ProjectExpense[];
  pettyCashEntries: PettyCashEntry[];
  loans: Loan[];
  loanExpenses: LoanExpense[];
  bankAccounts: BankAccount[];
  bankTransactions: BankTransaction[];
  firmDocuments: FirmDocument[];
  invoices: Invoice[];
  projectBills: ProjectBill[];
}

type FirebaseCollectionKey =
  | 'workspace'
  | 'workOrders'
  | 'purchaseOrders'
  | 'earnestMoney'
  | 'securityDeposits'
  | 'inventoryItems'
  | 'labourPayments'
  | 'vendors'
  | 'vendorTransactions'
  | 'gstPayments'
  | 'gstTdsReceipts'
  | 'incomeTaxRecords'
  | 'labourCessRecords'
  | 'projectExpenses'
  | 'pettyCashEntries'
  | 'loans'
  | 'loanExpenses'
  | 'bankAccounts'
  | 'bankTransactions'
  | 'firmDocuments'
  | 'invoices'
  | 'projectBills';

const firebaseRefreshListeners = new Set<(key?: FirebaseCollectionKey) => void>();
const firebaseBankPatchListeners = new Set<(id: string, fields: Omit<BankAccount, 'id' | 'ownerId'>) => void>();

function notifyFirebaseRefresh(key?: FirebaseCollectionKey): void {
  firebaseRefreshListeners.forEach((listener) => listener(key));
}

function emitFirebaseBankPatch(id: string, fields: Omit<BankAccount, 'id' | 'ownerId'>): void {
  firebaseBankPatchListeners.forEach((listener) => listener(id, fields));
}

export function useOperationsData(authReady: boolean, uid: string | undefined): OperationsState {
  const mariaState = useMariaOperationsData(IS_MARIADB_MODE, authReady, uid);
  const firebaseState = useFirebaseOperationsData(
    authReady && !IS_MARIADB_MODE,
    IS_MARIADB_MODE ? undefined : uid,
  );
  return IS_MARIADB_MODE ? mariaState : firebaseState;
}

function useFirebaseOperationsData(authReady: boolean, uid: string | undefined): OperationsState {
  const [workspace, setWorkspace] = useState<WorkspaceProfile | null>(null);
  const [workOrders, setWorkOrders] = useState<WorkOrder[]>([]);
  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrder[]>([]);
  const [earnestMoney, setEarnestMoney] = useState<EarnestMoney[]>([]);
  const [securityDeposits, setSecurityDeposits] = useState<SecurityDeposit[]>([]);
  const [inventoryItems, setInventoryItems] = useState<InventoryItem[]>([]);
  const [labourPayments, setLabourPayments] = useState<LabourPayment[]>([]);
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [vendorTransactions, setVendorTransactions] = useState<VendorTransaction[]>([]);
  const [gstPayments, setGstPayments] = useState<GstPayment[]>([]);
  const [gstTdsReceipts, setGstTdsReceipts] = useState<GstTdsReceipt[]>([]);
  const [incomeTaxRecords, setIncomeTaxRecords] = useState<IncomeTaxRecord[]>([]);
  const [labourCessRecords, setLabourCessRecords] = useState<LabourCessRecord[]>([]);
  const [projectExpenses, setProjectExpenses] = useState<ProjectExpense[]>([]);
  const [pettyCashEntries, setPettyCashEntries] = useState<PettyCashEntry[]>([]);
  const [loans, setLoans] = useState<Loan[]>([]);
  const [loanExpenses, setLoanExpenses] = useState<LoanExpense[]>([]);
  const [bankAccounts, setBankAccounts] = useState<BankAccount[]>([]);
  const [bankTransactions, setBankTransactions] = useState<BankTransaction[]>([]);
  const [firmDocuments, setFirmDocuments] = useState<FirmDocument[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [projectBills, setProjectBills] = useState<ProjectBill[]>([]);
  const [loadedFlags, setLoadedFlags] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (!authReady || !uid) {
      setWorkspace(null);
      setWorkOrders([]);
      setPurchaseOrders([]);
      setEarnestMoney([]);
      setSecurityDeposits([]);
      setInventoryItems([]);
      setLabourPayments([]);
      setVendors([]);
      setVendorTransactions([]);
      setGstPayments([]);
      setIncomeTaxRecords([]);
      setLabourCessRecords([]);
      setProjectExpenses([]);
      setPettyCashEntries([]);
      setLoans([]);
      setLoanExpenses([]);
      setBankAccounts([]);
      setBankTransactions([]);
      setFirmDocuments([]);
      setInvoices([]);
      setProjectBills([]);
      setLoadedFlags({});
      return;
    }

    let cancelled = false;
    const loaders = new Map<FirebaseCollectionKey, () => Promise<void>>();

    const markLoaded = (key: string) => {
      if (!cancelled) {
        setLoadedFlags((prev) => (prev[key] ? prev : { ...prev, [key]: true }));
      }
    };

    const runSafe = async (fn: () => Promise<void>) => {
      try {
        await fn();
      } catch (err) {
        if (!cancelled) {
          console.error(err);
        }
      }
    };

    // 1. Workspace profile (one-time getDoc instead of persistent listener)
    const loadWorkspace = async () => {
      try {
        const snap = await getDoc(doc(db, 'workspaces', uid));
        if (cancelled) return;
        if (snap.exists()) {
          const d = snap.data();
          const rawOwnerPhoto = typeof d.ownerPhotoDataUrl === 'string' ? d.ownerPhotoDataUrl : '';
          setWorkspace({
            id: snap.id,
            ownerId: String(d.ownerId ?? uid),
            companyName: String(d.companyName ?? 'Shiv Enterprise ERP'),
            companyAddress: String(d.companyAddress ?? ''),
            currencyCode: (d.currencyCode as CurrencyCode) ?? 'INR',
            ownerPhotoDataUrl: isValidPhotoDataUrl(rawOwnerPhoto) ? rawOwnerPhoto : '',
            customLoanClientNames: normalizeCustomLoanClientNames(d.customLoanClientNames),
            seeded: Boolean(d.seeded),
          });
        } else {
          setWorkspace(null);
        }
        markLoaded('workspace');
      } catch (err) {
        markLoaded('workspace');
        handleFirestoreError(err, OperationType.GET, `workspaces/${uid}`);
      }
    };
    loaders.set('workspace', () => runSafe(loadWorkspace));

    const subscribeList = <T>(
      colName: FirebaseCollectionKey,
      setter: (items: T[]) => void,
      mapper: (id: string, data: Record<string, unknown>) => T,
    ) => {
      let reqSeq = 0;
      const loadCollection = async () => {
        const mySeq = ++reqSeq;
        try {
          const q = query(collection(db, colName), where('ownerId', '==', uid), limit(150));
          const snap = await getDocs(q);
          if (cancelled || mySeq !== reqSeq) return;
          const items = snap.docs.map((d) => mapper(d.id, d.data() as Record<string, unknown>));
          setter(items);
          markLoaded(colName);
        } catch (err) {
          if (mySeq === reqSeq) markLoaded(colName);
          handleFirestoreError(err, OperationType.LIST, colName);
        }
      };
      loaders.set(colName, () => runSafe(loadCollection));
    };

    subscribeList<WorkOrder>('workOrders', setWorkOrders, (id, d) => ({
      id,
      ownerId: String(d.ownerId ?? ''),
      workOrderNo: String(d.workOrderNo ?? ''),
      workOrderDate: String(d.workOrderDate ?? d.startDate ?? ''),
      poNumber: String(d.poNumber ?? ''),
      poDate: String(d.poDate ?? ''),
      title: String(d.title ?? ''),
      clientName: String(d.clientName ?? ''),
      contractValue: Number(d.contractValue ?? 0),
      startDate: String(d.startDate ?? ''),
      targetDate: String(d.targetDate ?? ''),
      status: (d.status as WorkOrderStatus) ?? 'Active',
      notes: String(d.notes ?? ''),
      fileName: String(d.fileName ?? ''),
      fileType: String(d.fileType ?? ''),
      fileSize: Number(d.fileSize ?? 0),
      hasCloudFile: Boolean(d.hasCloudFile),
      chunkCount: Number(d.chunkCount ?? 0),
      operatorIds: normalizeOperatorIds(d.operatorIds),
      operatorNames: normalizeOperatorNames(d.operatorNames),
    }));

    subscribeList<PurchaseOrder>('purchaseOrders', setPurchaseOrders, (id, d) => ({
      id,
      ownerId: String(d.ownerId ?? ''),
      workOrderId: String(d.workOrderId ?? ''),
      workOrderNo: String(d.workOrderNo ?? ''),
      poNumber: String(d.poNumber ?? ''),
      poDate: String(d.poDate ?? ''),
      poAmount: Number(d.poAmount ?? 0),
      description: String(d.description ?? ''),
      status: (d.status as PurchaseOrderStatus) ?? 'Issued',
      operatorIds: normalizeOperatorIds(d.operatorIds),
      operatorNames: normalizeOperatorNames(d.operatorNames),
    }));

    subscribeList<EarnestMoney>('earnestMoney', setEarnestMoney, (id, d) => ({
      id,
      ownerId: String(d.ownerId ?? ''),
      workOrderId: String(d.workOrderId ?? ''),
      workOrderNo: String(d.workOrderNo ?? ''),
      instrumentNo: String(d.instrumentNo ?? ''),
      depositedAmount: Number(d.depositedAmount ?? 0),
      interestRate: Number(d.interestRate ?? 0),
      depositDate: String(d.depositDate ?? ''),
      withdrawnAmount: Number(d.withdrawnAmount ?? 0),
      withdrawalDate: String(d.withdrawalDate ?? ''),
      status: (d.status as EarnestMoneyStatus) ?? 'Held',
      remarks: String(d.remarks ?? ''),
      fileName: String(d.fileName ?? ''),
      fileType: String(d.fileType ?? ''),
      fileSize: Number(d.fileSize ?? 0),
      hasCloudFile: Boolean(d.hasCloudFile),
      chunkCount: Number(d.chunkCount ?? 0),
      operatorIds: normalizeOperatorIds(d.operatorIds),
      operatorNames: normalizeOperatorNames(d.operatorNames),
    }));

    subscribeList<SecurityDeposit>('securityDeposits', setSecurityDeposits, (id, d) => {
      const legacyDeposited = Number(d.depositedAmount ?? 0);
      const totalBillValue = Number(d.totalBillValue ?? (legacyDeposited > 0 ? legacyDeposited * 10 : 0));
      const securityAmount = Number(
        d.securityAmount ?? (legacyDeposited > 0 ? Math.round(legacyDeposited) : calculateSecurityAmount(totalBillValue)),
      );
      const rawStatus = String(d.status ?? 'Held');
      const status: SecurityDepositStatus =
        rawStatus === 'Released' || rawStatus === 'Withdrawn'
          ? 'Released'
          : rawStatus === 'Forfeited'
          ? 'Forfeited'
          : 'Held';
      return {
        id,
        ownerId: String(d.ownerId ?? ''),
        workOrderId: String(d.workOrderId ?? ''),
        workOrderNo: String(d.workOrderNo ?? ''),
        poId: String(d.poId ?? ''),
        poNumber: String(d.poNumber ?? ''),
        circleName: coerceCircleName(d.circleName),
        subDivisionName: String(d.subDivisionName ?? ''),
        commencementDate: String(d.commencementDate ?? d.depositDate ?? ''),
        completionDate: String(d.completionDate ?? d.maturityDate ?? ''),
        cbNo: String(d.cbNo ?? d.instrumentNo ?? ''),
        cbDate: String(d.cbDate ?? ''),
        mbPageNo: String(d.mbPageNo ?? ''),
        totalBillValue,
        securityAmount,
        status,
        remarks: String(d.remarks ?? ''),
        operatorIds: normalizeOperatorIds(d.operatorIds),
        operatorNames: normalizeOperatorNames(d.operatorNames),
      };
    });

    subscribeList<InventoryItem>('inventoryItems', setInventoryItems, (id, d) => ({
      id,
      ownerId: String(d.ownerId ?? ''),
      sku: String(d.sku ?? ''),
      name: String(d.name ?? ''),
      category: String(d.category ?? ''),
      unit: String(d.unit ?? ''),
      quantity: Number(d.quantity ?? 0),
      minThreshold: Number(d.minThreshold ?? 0),
      unitCost: Number(d.unitCost ?? 0),
      workOrderNo: String(d.workOrderNo ?? ''),
      lastUpdatedDate: String(d.lastUpdatedDate ?? ''),
      operatorIds: normalizeOperatorIds(d.operatorIds),
      operatorNames: normalizeOperatorNames(d.operatorNames),
    }));

    subscribeList<LabourPayment>('labourPayments', setLabourPayments, (id, d) => {
      const netPaid = Number(d.netPaid ?? 0);
      const totalAmount = Number(d.totalAmount ?? netPaid);
      const rawList = Array.isArray(d.balancePayments) ? d.balancePayments : null;
      const legacyBalAmt = Number(d.balancePaidAmount ?? 0);
      const legacyBalDate = String(d.balancePaymentDate ?? '');
      const legacyBalVch = String(d.balanceVoucherNo ?? '');
      const balancePayments: BalancePaymentEntry[] = rawList
        ? rawList.map((item) => {
            const obj = (item ?? {}) as Record<string, unknown>;
            const modeVal = obj.paymentMode;
            const paymentMode =
              modeVal && BLUEPRINT_LIMITS.LabourPayment.paymentModes.includes(modeVal as PaymentMode)
                ? (modeVal as PaymentMode)
                : undefined;
            const bankAccountId = obj.bankAccountId ? String(obj.bankAccountId) : '';
            const bankAccountName = obj.bankAccountName ? String(obj.bankAccountName) : '';
            return {
              amount: Number(obj.amount ?? 0),
              paymentDate: String(obj.paymentDate ?? ''),
              voucherNo: String(obj.voucherNo ?? ''),
              ...(paymentMode ? { paymentMode } : {}),
              ...(bankAccountId ? { bankAccountId } : {}),
              ...(bankAccountName ? { bankAccountName } : {}),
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
      return {
        id,
        ownerId: String(d.ownerId ?? ''),
        workOrderId: String(d.workOrderId ?? ''),
        workOrderNo: String(d.workOrderNo ?? ''),
        workerName: String(d.workerName ?? ''),
        trade: String(d.trade ?? ''),
        paymentDate: String(d.paymentDate ?? ''),
        daysWorked: Number(d.daysWorked ?? 0),
        dailyRate: Number(d.dailyRate ?? 0),
        deductions: Number(d.deductions ?? 0),
        totalAmount,
        initialPaid,
        balancePaidAmount,
        balancePaymentDate: legacyBalDate,
        balanceVoucherNo: legacyBalVch,
        balancePayments,
        netPaid,
        balanceAmount,
        paymentMode: (d.paymentMode as PaymentMode) ?? 'Bank Transfer',
        bankAccountId: String(d.bankAccountId ?? ''),
        bankAccountName: String(d.bankAccountName ?? ''),
        voucherNo: String(d.voucherNo ?? ''),
        operatorIds: normalizeOperatorIds(d.operatorIds),
        operatorNames: normalizeOperatorNames(d.operatorNames),
      };
    });

    subscribeList<Vendor>('vendors', setVendors, (id, d) => ({
      id,
      ownerId: String(d.ownerId ?? ''),
      vendorName: String(d.vendorName ?? ''),
      contactPerson: String(d.contactPerson ?? ''),
      phone: String(d.phone ?? ''),
      category: String(d.category ?? ''),
      gstOrTaxId: String(d.gstOrTaxId ?? ''),
      openingBalance: Number(d.openingBalance ?? 0),
      operatorIds: normalizeOperatorIds(d.operatorIds),
      operatorNames: normalizeOperatorNames(d.operatorNames),
    }));

    subscribeList<VendorTransaction>('vendorTransactions', setVendorTransactions, (id, d) => {
      const txType = (d.txType as VendorTxType) ?? 'Purchase';
      const rawAmount = Number(d.amount ?? 0);
      const breakdown = deriveVendorPurchaseBreakdown({
        txType,
        amount: rawAmount,
        baseAmount: typeof d.baseAmount === 'number' ? d.baseAmount : null,
        gstAmount: typeof d.gstAmount === 'number' ? d.gstAmount : null,
      });
      return {
        id,
        ownerId: String(d.ownerId ?? ''),
        vendorId: String(d.vendorId ?? ''),
        vendorName: String(d.vendorName ?? ''),
        workOrderNo: String(d.workOrderNo ?? ''),
        txType,
        txDate: String(d.txDate ?? ''),
        amount: breakdown.totalAmount,
        baseAmount: breakdown.baseAmount,
        gstAmount: breakdown.gstAmount,
        referenceNo: String(d.referenceNo ?? ''),
        paymentMode: String(d.paymentMode ?? 'Credit'),
        bankAccountId: String(d.bankAccountId ?? ''),
        bankAccountName: String(d.bankAccountName ?? ''),
        projectExpenseId: String(d.projectExpenseId ?? ''),
        description: String(d.description ?? ''),
        operatorIds: normalizeOperatorIds(d.operatorIds),
        operatorNames: normalizeOperatorNames(d.operatorNames),
      };
    });

    subscribeList<ProjectExpense>('projectExpenses', setProjectExpenses, (id, d) => ({
      id,
      ownerId: String(d.ownerId ?? ''),
      workOrderId: String(d.workOrderId ?? ''),
      workOrderNo: String(d.workOrderNo ?? ''),
      expenseDate: String(d.expenseDate ?? ''),
      category: String(d.category ?? ''),
      title: String(d.title ?? ''),
      paidTo: String(d.paidTo ?? ''),
      amount: Number(d.amount ?? 0),
      paymentMode: coerceProjectExpensePaymentMode(d.paymentMode),
      bankAccountId: String(d.bankAccountId ?? ''),
      bankAccountName: String(d.bankAccountName ?? ''),
      loanId: String(d.loanId ?? ''),
      borrowerName: String(d.borrowerName ?? ''),
      vendorAllocations: sanitizeProjectExpenseVendorAllocations(d.vendorAllocations),
      status: (d.status === 'Unpaid' ? 'Unpaid' : 'Paid') as ProjectExpenseStatus,
      voucherNo: String(d.voucherNo ?? ''),
      remarks: String(d.remarks ?? ''),
      operatorIds: normalizeOperatorIds(d.operatorIds),
      operatorNames: normalizeOperatorNames(d.operatorNames),
    }));

    subscribeList<PettyCashEntry>('pettyCashEntries', setPettyCashEntries, (id, d) => ({
      id,
      ownerId: String(d.ownerId ?? ''),
      entryDate: String(d.entryDate ?? ''),
      entryType: (d.entryType === 'Cash In' ? 'Cash In' : 'Cash Out') as PettyCashEntryType,
      category: String(d.category ?? ''),
      title: String(d.title ?? ''),
      partyName: String(d.partyName ?? ''),
      amount: Number(d.amount ?? 0),
      voucherNo: String(d.voucherNo ?? ''),
      bankAccountId: String(d.bankAccountId ?? ''),
      bankAccountName: String(d.bankAccountName ?? ''),
      loanId: String(d.loanId ?? ''),
      borrowerName: String(d.borrowerName ?? ''),
      operatorId: String(d.operatorId ?? ''),
      operatorName: String(d.operatorName ?? ''),
      operatorIds: normalizeOperatorIds(d.operatorIds),
      operatorNames: normalizeOperatorNames(d.operatorNames),
      remarks: String(d.remarks ?? ''),
    }));

    subscribeList<GstPayment>('gstPayments', setGstPayments, (id, d) => ({
      id,
      ownerId: String(d.ownerId ?? ''),
      workOrderId: String(d.workOrderId ?? ''),
      workOrderNo: String(d.workOrderNo ?? ''),
      paymentDate: String(d.paymentDate ?? ''),
      amount: Number(d.amount ?? 0),
      paymentMode: (d.paymentMode as PaymentMode) ?? 'Bank Transfer',
      bankAccountId: String(d.bankAccountId ?? ''),
      bankAccountName: String(d.bankAccountName ?? ''),
      challanNo: String(d.challanNo ?? ''),
      remarks: String(d.remarks ?? ''),
      operatorIds: normalizeOperatorIds(d.operatorIds),
      operatorNames: normalizeOperatorNames(d.operatorNames),
    }));

    subscribeList<GstTdsReceipt>('gstTdsReceipts', setGstTdsReceipts, (id, d) => ({
      id,
      ownerId: String(d.ownerId ?? ''),
      workOrderId: String(d.workOrderId ?? ''),
      workOrderNo: String(d.workOrderNo ?? ''),
      invoiceId: String(d.invoiceId ?? ''),
      invoiceNo: String(d.invoiceNo ?? ''),
      receivedDate: String(d.receivedDate ?? ''),
      cgstTdsAmount: Number(d.cgstTdsAmount ?? 0),
      sgstTdsAmount: Number(d.sgstTdsAmount ?? 0),
      amount: Number(d.amount ?? 0),
      portalReferenceNo: String(d.portalReferenceNo ?? ''),
      remarks: String(d.remarks ?? ''),
      operatorIds: normalizeOperatorIds(d.operatorIds),
      operatorNames: normalizeOperatorNames(d.operatorNames),
    }));

    subscribeList<IncomeTaxRecord>('incomeTaxRecords', setIncomeTaxRecords, (id, d) => ({
      id,
      ownerId: String(d.ownerId ?? ''),
      workOrderId: String(d.workOrderId ?? ''),
      workOrderNo: String(d.workOrderNo ?? ''),
      recordDate: String(d.recordDate ?? ''),
      recordType: (BLUEPRINT_LIMITS.IncomeTaxRecord.recordTypes as readonly string[]).includes(
        String(d.recordType ?? ''),
      )
        ? (d.recordType as IncomeTaxRecordType)
        : 'TDS Deducted (Invoice)',
      financialYear: String(d.financialYear ?? ''),
      challanOrCertNo: String(d.challanOrCertNo ?? ''),
      panOrTan: String(d.panOrTan ?? ''),
      taxableValue: Number(d.taxableValue ?? 0),
      amount: Number(d.amount ?? 0),
      paymentMode: (d.paymentMode as PaymentMode) ?? 'Bank Transfer',
      bankAccountId: String(d.bankAccountId ?? ''),
      bankAccountName: String(d.bankAccountName ?? ''),
      remarks: String(d.remarks ?? ''),
      operatorIds: normalizeOperatorIds(d.operatorIds),
      operatorNames: normalizeOperatorNames(d.operatorNames),
    }));

    subscribeList<LabourCessRecord>('labourCessRecords', setLabourCessRecords, (id, d) => ({
      id,
      ownerId: String(d.ownerId ?? ''),
      workOrderId: String(d.workOrderId ?? ''),
      workOrderNo: String(d.workOrderNo ?? ''),
      recordDate: String(d.recordDate ?? ''),
      recordType: (BLUEPRINT_LIMITS.LabourCessRecord.recordTypes as readonly string[]).includes(
        String(d.recordType ?? ''),
      )
        ? (d.recordType as LabourCessRecordType)
        : 'Cess Deducted (Invoice)',
      financialYear: String(d.financialYear ?? ''),
      challanOrRefNo: String(d.challanOrRefNo ?? ''),
      departmentName: String(d.departmentName ?? ''),
      grossBillValue: Number(d.grossBillValue ?? 0),
      amount: Number(d.amount ?? 0),
      paymentMode: (d.paymentMode as PaymentMode) ?? 'Bank Transfer',
      bankAccountId: String(d.bankAccountId ?? ''),
      bankAccountName: String(d.bankAccountName ?? ''),
      remarks: String(d.remarks ?? ''),
      operatorIds: normalizeOperatorIds(d.operatorIds),
      operatorNames: normalizeOperatorNames(d.operatorNames),
    }));

    subscribeList<Loan>('loans', setLoans, (id, d) => {
      const loanAmount = Number(d.loanAmount ?? 0);
      const legacyPaidAmount = Number(d.paidAmount ?? 0);
      const legacyPaidDate = String(d.paidDate ?? '');
      const legacyMode = coerceLoanPaymentMode(d.paymentMode);
      const rawList = Array.isArray(d.repayments) ? d.repayments : null;
      const repayments: LoanRepaymentEntry[] = rawList
        ? rawList.map((item) => {
            const obj = (item ?? {}) as Record<string, unknown>;
            const bankAccountId = obj.bankAccountId ? String(obj.bankAccountId) : '';
            const bankAccountName = obj.bankAccountName ? String(obj.bankAccountName) : '';
            return {
              amount: Number(obj.amount ?? 0),
              paidDate: String(obj.paidDate ?? ''),
              paymentMode: coerceLoanPaymentMode(obj.paymentMode),
              ...(bankAccountId ? { bankAccountId } : {}),
              ...(bankAccountName ? { bankAccountName } : {}),
            };
          })
        : legacyPaidAmount > 0 && legacyPaidDate
          ? [{ amount: legacyPaidAmount, paidDate: legacyPaidDate, paymentMode: legacyMode }]
          : [];
      const paidAmount =
        repayments.length > 0
          ? Math.min(
              loanAmount,
              Math.round(repayments.reduce((s, r) => s + r.amount, 0) * 100) / 100,
            )
          : legacyPaidAmount;
      const paidDate =
        repayments.length > 0 ? repayments[repayments.length - 1].paidDate : legacyPaidDate;
      const paymentMode =
        repayments.length > 0 ? repayments[repayments.length - 1].paymentMode : legacyMode;
      const bankAccountId = String(d.bankAccountId ?? '');
      const bankAccountName = String(d.bankAccountName ?? '');
      return {
        id,
        ownerId: String(d.ownerId ?? ''),
        borrowerName: String(d.borrowerName ?? ''),
        loanAmount,
        loanDate: String(d.loanDate ?? ''),
        customFieldLabel: String(d.customFieldLabel ?? ''),
        customFieldValue: String(d.customFieldValue ?? ''),
        paidAmount,
        paidDate,
        paymentMode,
        ...(bankAccountId ? { bankAccountId } : {}),
        ...(bankAccountName ? { bankAccountName } : {}),
        repayments,
        paymentDetails: String(d.paymentDetails ?? ''),
        status: (d.status as LoanStatus) ?? 'Pending',
        operatorIds: normalizeOperatorIds(d.operatorIds),
        operatorNames: normalizeOperatorNames(d.operatorNames),
      };
    });

    subscribeList<LoanExpense>('loanExpenses', setLoanExpenses, (id, d) => ({
      id,
      ownerId: String(d.ownerId ?? ''),
      loanId: String(d.loanId ?? ''),
      borrowerName: String(d.borrowerName ?? ''),
      workOrderId: String(d.workOrderId ?? ''),
      workOrderNo: String(d.workOrderNo ?? ''),
      clientName: String(d.clientName ?? ''),
      expenseDate: String(d.expenseDate ?? ''),
      expenseType: (BLUEPRINT_LIMITS.LoanExpense.expenseTypes as readonly string[]).includes(
        String(d.expenseType ?? ''),
      )
        ? (d.expenseType as LoanExpenseType)
        : 'Misc Exp',
      title: String(d.title ?? ''),
      paidTo: String(d.paidTo ?? ''),
      projectExpenseId: String(d.projectExpenseId ?? ''),
      vendorId: String(d.vendorId ?? ''),
      vendorName: String(d.vendorName ?? ''),
      status: d.status === 'Unpaid' ? 'Unpaid' : 'Paid',
      amount: Number(d.amount ?? 0),
      paymentMode: coerceLoanPaymentMode(d.paymentMode),
      bankAccountId: String(d.bankAccountId ?? ''),
      bankAccountName: String(d.bankAccountName ?? ''),
      remarks: String(d.remarks ?? ''),
    }));

    subscribeList<BankAccount>('bankAccounts', setBankAccounts, (id, d) => ({
      id,
      ownerId: String(d.ownerId ?? ''),
      bankName: String(d.bankName ?? ''),
      accountHolderName: String(d.accountHolderName ?? ''),
      accountNumber: String(d.accountNumber ?? ''),
      ifscCode: String(d.ifscCode ?? ''),
      branchName: String(d.branchName ?? ''),
      accountType: (BLUEPRINT_LIMITS.BankAccount.accountTypes as readonly string[]).includes(
        String(d.accountType ?? ''),
      )
        ? (d.accountType as BankAccountType)
        : 'Current',
      openingBalance: Number(d.openingBalance ?? 0),
      upiId: String(d.upiId ?? ''),
      status: (BLUEPRINT_LIMITS.BankAccount.statuses as readonly string[]).includes(
        String(d.status ?? ''),
      )
        ? (d.status as BankAccountStatus)
        : 'Active',
      remarks: String(d.remarks ?? ''),
    }));

    subscribeList<BankTransaction>('bankTransactions', setBankTransactions, (id, d) => ({
      id,
      ownerId: String(d.ownerId ?? ''),
      bankAccountId: String(d.bankAccountId ?? ''),
      bankAccountName: String(d.bankAccountName ?? ''),
      txDate: String(d.txDate ?? ''),
      txType: d.txType === 'Debit' ? 'Debit' : 'Credit',
      amount: Number(d.amount ?? 0),
      paymentMode: (BLUEPRINT_LIMITS.BankTransaction.paymentModes as readonly string[]).includes(
        String(d.paymentMode ?? ''),
      )
        ? (d.paymentMode as PaymentMode)
        : 'Bank Transfer',
      referenceNo: String(d.referenceNo ?? ''),
      description: String(d.description ?? ''),
      balanceAfter: Number(d.balanceAfter ?? 0),
      operatorIds: normalizeBankTxOperatorIds(d.operatorIds),
      operatorNames: normalizeBankTxOperatorNames(d.operatorNames),
    }));

    subscribeList<FirmDocument>('firmDocuments', setFirmDocuments, (id, d) => ({
      id,
      ownerId: String(d.ownerId ?? ''),
      documentType: String(d.documentType ?? ''),
      documentTitle: String(d.documentTitle ?? ''),
      documentNumber: String(d.documentNumber ?? ''),
      issuingAuthority: String(d.issuingAuthority ?? ''),
      issueDate: String(d.issueDate ?? ''),
      expiryDate: String(d.expiryDate ?? ''),
      fileName: String(d.fileName ?? ''),
      fileType: String(d.fileType ?? 'application/pdf'),
      fileSize: Number(d.fileSize ?? 0),
      hasLocalFile: Boolean(d.hasLocalFile),
      hasCloudFile: Boolean(d.hasCloudFile),
      chunkCount: Number(d.chunkCount ?? 0),
      remarks: String(d.remarks ?? ''),
    }));

    subscribeList<Invoice>('invoices', setInvoices, (id, d) => {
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
      return {
        id,
        ownerId: String(d.ownerId ?? ''),
        workOrderId: String(d.workOrderId ?? ''),
        workOrderNo: String(d.workOrderNo ?? ''),
        invoiceNo: String(d.invoiceNo ?? ''),
        invoiceDate: String(d.invoiceDate ?? ''),
        supplierName: String(d.supplierName ?? ''),
        supplierAddress: String(d.supplierAddress ?? ''),
        supplierGstin: String(d.supplierGstin ?? ''),
        supplierPan: String(d.supplierPan ?? ''),
        supplierState: String(d.supplierState ?? ''),
        supplierStateCode: String(d.supplierStateCode ?? ''),
        supplierContact: String(d.supplierContact ?? ''),
        billedToName: String(d.billedToName ?? ''),
        billedToAddress: String(d.billedToAddress ?? ''),
        billedToGstin: String(d.billedToGstin ?? ''),
        billedToPan: String(d.billedToPan ?? ''),
        buyersOrderNo: String(d.buyersOrderNo ?? ''),
        buyersOrderDate: String(d.buyersOrderDate ?? ''),
        mbNo: String(d.mbNo ?? ''),
        pageNo: String(d.pageNo ?? ''),
        receiptVoucherNo: String(d.receiptVoucherNo ?? ''),
        receiptVoucherDate: String(d.receiptVoucherDate ?? ''),
        dateOfCompletion: String(d.dateOfCompletion ?? ''),
        poNo: String(d.poNo ?? ''),
        poDate: String(d.poDate ?? ''),
        items,
        totalTaxableAmount: Number(d.totalTaxableAmount ?? 0),
        totalCgstAmount: Number(d.totalCgstAmount ?? 0),
        totalSgstAmount: Number(d.totalSgstAmount ?? 0),
        totalInvoiceValue: Number(d.totalInvoiceValue ?? 0),
        roundedOffTotal: Number(d.roundedOffTotal ?? 0),
        amountInWords: String(d.amountInWords ?? ''),
        bankName: String(d.bankName ?? ''),
        bankAccountNo: String(d.bankAccountNo ?? ''),
        bankIfsc: String(d.bankIfsc ?? ''),
        jurisdictionNote: String(d.jurisdictionNote ?? ''),
        certificationNote: String(d.certificationNote ?? ''),
        status: (d.status as InvoiceStatus) ?? 'Draft',
        gstHoldStatus: (
          d.gstHoldStatus === 'Held' || d.gstHoldStatus === 'Released'
            ? d.gstHoldStatus
            : 'None'
        ) as InvoiceGstHoldStatus,
        gstHoldAmount:
          typeof d.gstHoldAmount === 'number' && Number.isFinite(d.gstHoldAmount)
            ? Number(d.gstHoldAmount)
            : 0,
        gstReleasedDate: String(d.gstReleasedDate ?? ''),
        gstReleasedBankAccountId: String(d.gstReleasedBankAccountId ?? ''),
        gstReleasedBankName: String(d.gstReleasedBankName ?? ''),
        operatorIds: normalizeOperatorIds(d.operatorIds),
        operatorNames: normalizeOperatorNames(d.operatorNames),
      };
    });

    subscribeList<ProjectBill>('projectBills', setProjectBills, (id, d) => {
      const rawItems = Array.isArray(d.items) ? d.items : [];
      const items: ProjectBillItem[] = rawItems.map((it, idx) => {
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
      return {
        id,
        ownerId: String(d.ownerId ?? ''),
        workOrderId: String(d.workOrderId ?? ''),
        nameOfWork: String(d.nameOfWork ?? ''),
        contractorName: String(d.contractorName ?? DEFAULT_BILL_PROFILE.contractorName),
        workOrderNo: String(d.workOrderNo ?? ''),
        gstNo: String(d.gstNo ?? DEFAULT_BILL_PROFILE.gstNo),
        billNo: String(d.billNo ?? ''),
        poNo: String(d.poNo ?? ''),
        bookNo: String(d.bookNo ?? ''),
        pageNo: String(d.pageNo ?? ''),
        items,
        subTotal: Number(d.subTotal ?? 0),
        cgstRate: Number(d.cgstRate ?? DEFAULT_BILL_PROFILE.defaultCgstRate),
        cgstAmount: Number(d.cgstAmount ?? 0),
        sgstRate: Number(d.sgstRate ?? DEFAULT_BILL_PROFILE.defaultSgstRate),
        sgstAmount: Number(d.sgstAmount ?? 0),
        totalAmount: Number(d.totalAmount ?? 0),
        roundedOffTotal: Number(d.roundedOffTotal ?? 0),
        amountInWords: String(d.amountInWords ?? ''),
      };
    });

    const refreshListener = (key?: FirebaseCollectionKey) => {
      if (key) {
        const loader = loaders.get(key);
        if (loader) void loader();
      } else {
        loaders.forEach((loader) => void loader());
      }
    };
    const handleBankPatch = (id: string, fields: Omit<BankAccount, 'id' | 'ownerId'>) => {
      if (cancelled) return;
      setBankAccounts((prev) =>
        prev.map((acc) => (acc.id === id ? { ...acc, ...fields } : acc)),
      );
    };

    firebaseRefreshListeners.add(refreshListener);
    firebaseBankPatchListeners.add(handleBankPatch);
    loaders.forEach((loader) => void loader());

    return () => {
      cancelled = true;
      firebaseRefreshListeners.delete(refreshListener);
      firebaseBankPatchListeners.delete(handleBankPatch);
    };
  }, [authReady, uid]);

  const expectedKeys = [
    'workspace',
    'workOrders',
    'purchaseOrders',
    'earnestMoney',
    'securityDeposits',
    'inventoryItems',
    'labourPayments',
    'vendors',
    'vendorTransactions',
    'gstPayments',
    'gstTdsReceipts',
    'incomeTaxRecords',
    'labourCessRecords',
    'projectExpenses',
    'pettyCashEntries',
    'loans',
    'loanExpenses',
    'bankAccounts',
    'bankTransactions',
    'firmDocuments',
    'invoices',
    'projectBills',
  ];
  const loading = Boolean(authReady && uid && expectedKeys.some((k) => !loadedFlags[k]));

  return {
    loading,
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
  };
}

// -----------------------------------------------------------------------------
// Workspace Profile Operations
// -----------------------------------------------------------------------------
export async function upsertWorkspaceProfile(
  uid: string,
  exists: boolean,
  input: { companyName: string; companyAddress: string; currencyCode: CurrencyCode; seeded?: boolean },
): Promise<void> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return upsertWorkspaceProfileMaria(input);
  }
  const path = `workspaces/${uid}`;
  const payload = {
    ownerId: uid,
    companyName: clampString(input.companyName, BLUEPRINT_LIMITS.WorkspaceProfile.companyName.maxLength) || 'Shiv Enterprise ERP',
    companyAddress: clampString(input.companyAddress, BLUEPRINT_LIMITS.WorkspaceProfile.companyAddress.maxLength),
    currencyCode: input.currencyCode,
    seeded: Boolean(input.seeded),
  };

  try {
    if (!exists) {
      await setDoc(doc(db, 'workspaces', uid), {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(doc(db, 'workspaces', uid), {
        companyName: payload.companyName,
        companyAddress: payload.companyAddress,
        currencyCode: payload.currencyCode,
        updatedAt: serverTimestamp(),
      });
    }
    notifyFirebaseRefresh('workspace');
  } catch (error) {
    handleFirestoreError(error, exists ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function updateWorkspaceOwnerPhoto(
  uid: string,
  exists: boolean,
  photoDataUrl: string,
): Promise<void> {
  assertAdminAccess();
  const cleanPhoto = photoDataUrl.trim();
  if (cleanPhoto && !isValidPhotoDataUrl(cleanPhoto)) {
    throw new Error('Invalid profile picture format or image is too large.');
  }
  if (IS_MARIADB_MODE) {
    return;
  }
  const path = `workspaces/${uid}`;
  try {
    if (!exists) {
      await setDoc(doc(db, 'workspaces', uid), {
        ownerId: uid,
        companyName: 'Shiv Enterprise ERP',
        companyAddress: '',
        currencyCode: 'INR',
        ownerPhotoDataUrl: cleanPhoto,
        seeded: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(doc(db, 'workspaces', uid), {
        ownerPhotoDataUrl: cleanPhoto,
        updatedAt: serverTimestamp(),
      });
    }
    notifyFirebaseRefresh('workspace');
  } catch (error) {
    handleFirestoreError(error, exists ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function updateCustomLoanClientNames(
  uid: string,
  exists: boolean,
  names: string[],
): Promise<void> {
  assertAdminAccess();
  const cleanNames = normalizeCustomLoanClientNames(names);
  if (IS_MARIADB_MODE) {
    return updateCustomLoanClientNamesMaria(cleanNames);
  }
  const path = `workspaces/${uid}`;
  try {
    if (!exists) {
      await setDoc(doc(db, 'workspaces', uid), {
        ownerId: uid,
        companyName: 'Shiv Enterprise ERP',
        companyAddress: '',
        currencyCode: 'INR',
        customLoanClientNames: cleanNames,
        seeded: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(doc(db, 'workspaces', uid), {
        customLoanClientNames: cleanNames,
        updatedAt: serverTimestamp(),
      });
    }
    notifyFirebaseRefresh('workspace');
  } catch (error) {
    handleFirestoreError(error, exists ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export type OperatorCollectionApiKey =
  | 'work-orders'
  | 'purchase-orders'
  | 'earnest-money'
  | 'security-deposits'
  | 'inventory'
  | 'labour-payments'
  | 'vendors'
  | 'vendor-transactions'
  | 'gst-payments'
  | 'gst-tds-receipts'
  | 'income-tax-records'
  | 'labour-cess-records'
  | 'project-expenses'
  | 'invoices'
  | 'loans'
  | 'petty-cash';

const FIRESTORE_COL_BY_API_KEY: Record<OperatorCollectionApiKey, FirebaseCollectionKey> = {
  'work-orders': 'workOrders',
  'purchase-orders': 'purchaseOrders',
  'earnest-money': 'earnestMoney',
  'security-deposits': 'securityDeposits',
  inventory: 'inventoryItems',
  'labour-payments': 'labourPayments',
  vendors: 'vendors',
  'vendor-transactions': 'vendorTransactions',
  'gst-payments': 'gstPayments',
  'gst-tds-receipts': 'gstTdsReceipts',
  'income-tax-records': 'incomeTaxRecords',
  'labour-cess-records': 'labourCessRecords',
  'project-expenses': 'projectExpenses',
  invoices: 'invoices',
  loans: 'loans',
  'petty-cash': 'pettyCashEntries',
};

export async function updateRecordOperators(
  apiKey: OperatorCollectionApiKey,
  id: string,
  operatorIds: string[],
  operatorNames: string[],
): Promise<void> {
  assertAdminAccess();
  const clean = buildOperatorFields({ operatorIds, operatorNames });
  if (IS_MARIADB_MODE) {
    return updateRecordOperatorsMaria(apiKey, id, clean.operatorIds, clean.operatorNames);
  }
  const colName = FIRESTORE_COL_BY_API_KEY[apiKey];
  const path = `${colName}/${id}`;
  try {
    await updateDoc(doc(db, colName, id), {
      operatorIds: clean.operatorIds,
      operatorNames: clean.operatorNames,
      updatedAt: serverTimestamp(),
    });
    notifyFirebaseRefresh(colName);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// -----------------------------------------------------------------------------
// Work Order Operations
// -----------------------------------------------------------------------------
export async function createWorkOrder(
  uid: string,
  input: Omit<WorkOrder, 'id' | 'ownerId'>,
  file?: File | null,
): Promise<string> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return createWorkOrderMaria(input, file);
  }
  const id = makeId('wo');
  const path = `workOrders/${id}`;
  if (!isValidDateStr(input.workOrderDate) || !isValidDateStr(input.startDate) || !isValidDateStr(input.targetDate)) {
    throw new Error('Work Order Date, Start Date, and Target Date must use YYYY-MM-DD format.');
  }
  if (!isValidOptionalDateStr(input.poDate)) {
    throw new Error('P.O. Date must use YYYY-MM-DD format.');
  }
  if (file) {
    if (file.size > BLUEPRINT_LIMITS.FirmDocument.maxFileBytes) {
      throw new Error('Work Order PDF must be 25 MB or less.');
    }
    await saveDocumentFile(id, file);
  }
  let createdParent = false;
  try {
    await setDoc(doc(db, 'workOrders', id), {
      ownerId: uid,
      workOrderNo: clampString(input.workOrderNo, BLUEPRINT_LIMITS.WorkOrder.workOrderNo.maxLength),
      workOrderDate: input.workOrderDate,
      poNumber: clampString(input.poNumber, BLUEPRINT_LIMITS.WorkOrder.poNumber.maxLength),
      poDate: input.poDate,
      title: clampString(input.title, BLUEPRINT_LIMITS.WorkOrder.title.maxLength),
      clientName: clampString(input.clientName, BLUEPRINT_LIMITS.WorkOrder.clientName.maxLength),
      contractValue: toNonNegNumber(input.contractValue),
      startDate: input.startDate,
      targetDate: input.targetDate,
      status: input.status,
      notes: clampString(input.notes, BLUEPRINT_LIMITS.WorkOrder.notes.maxLength),
      fileName: clampString(
        file ? file.name : String(input.fileName ?? ''),
        BLUEPRINT_LIMITS.FirmDocument.fileName.maxLength,
      ),
      fileType: clampString(
        file ? file.type || 'application/pdf' : String(input.fileType ?? ''),
        BLUEPRINT_LIMITS.FirmDocument.fileType.maxLength,
      ),
      fileSize: toNonNegNumber(file ? file.size : input.fileSize ?? 0),
      hasCloudFile: false,
      chunkCount: 0,
      ...buildOperatorFields(input),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    createdParent = true;

    if (file) {
      const { chunkCount } = await uploadDocumentChunks(uid, id, file, 'workOrders');
      await updateDoc(doc(db, 'workOrders', id), {
        hasCloudFile: true,
        chunkCount,
        updatedAt: serverTimestamp(),
      });
    }
    notifyFirebaseRefresh('workOrders');
    return id;
  } catch (error) {
    if (createdParent) {
      try {
        await deleteDoc(doc(db, 'workOrders', id));
      } catch {
        // Ignore rollback failure
      }
    }
    if (file) {
      await deleteDocumentFile(id);
    }
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateWorkOrder(
  id: string,
  input: Pick<
    WorkOrder,
    | 'workOrderDate'
    | 'poNumber'
    | 'poDate'
    | 'title'
    | 'clientName'
    | 'contractValue'
    | 'startDate'
    | 'targetDate'
    | 'status'
    | 'notes'
    | 'operatorIds'
    | 'operatorNames'
  >,
  file?: File | null,
  uid?: string,
): Promise<void> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return updateWorkOrderMaria(id, input, file);
  }
  const path = `workOrders/${id}`;
  if (!isValidDateStr(input.workOrderDate) || !isValidDateStr(input.startDate) || !isValidDateStr(input.targetDate)) {
    throw new Error('Work Order Date, Start Date, and Target Date must use YYYY-MM-DD format.');
  }
  if (!isValidOptionalDateStr(input.poDate)) {
    throw new Error('P.O. Date must use YYYY-MM-DD format.');
  }
  if (file && file.size > BLUEPRINT_LIMITS.FirmDocument.maxFileBytes) {
    throw new Error('Work Order PDF must be 25 MB or less.');
  }
  try {
    let chunkCount = 0;
    let previousChunkIds: string[] = [];
    if (file && uid) {
      await saveDocumentFile(id, file);
      const uploaded = await uploadDocumentChunks(uid, id, file, 'workOrders');
      chunkCount = uploaded.chunkCount;
      previousChunkIds = uploaded.previousChunkIds;
    }

    await updateDoc(doc(db, 'workOrders', id), {
      workOrderDate: input.workOrderDate,
      poNumber: clampString(input.poNumber, BLUEPRINT_LIMITS.WorkOrder.poNumber.maxLength),
      poDate: input.poDate,
      title: clampString(input.title, BLUEPRINT_LIMITS.WorkOrder.title.maxLength),
      clientName: clampString(input.clientName, BLUEPRINT_LIMITS.WorkOrder.clientName.maxLength),
      contractValue: toNonNegNumber(input.contractValue),
      startDate: input.startDate,
      targetDate: input.targetDate,
      status: input.status,
      notes: clampString(input.notes, BLUEPRINT_LIMITS.WorkOrder.notes.maxLength),
      ...(file && uid
        ? {
            fileName: clampString(file.name, BLUEPRINT_LIMITS.FirmDocument.fileName.maxLength),
            fileType: clampString(
              file.type || 'application/pdf',
              BLUEPRINT_LIMITS.FirmDocument.fileType.maxLength,
            ),
            fileSize: toNonNegNumber(file.size),
            hasCloudFile: true,
            chunkCount,
          }
        : {}),
      ...(input.operatorIds !== undefined || input.operatorNames !== undefined
        ? buildOperatorFields(input)
        : {}),
      updatedAt: serverTimestamp(),
    });
    if (file && uid && previousChunkIds.length > 0) {
      await deleteChunkDocs(id, uid, previousChunkIds, 'workOrders');
    }
    notifyFirebaseRefresh('workOrders');
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function attachWorkOrderFile(
  uid: string,
  id: string,
  file: File,
): Promise<void> {
  assertAdminAccess();
  if (file.size > BLUEPRINT_LIMITS.FirmDocument.maxFileBytes) {
    throw new Error('Work Order PDF must be 25 MB or less.');
  }
  if (IS_MARIADB_MODE) {
    return attachWorkOrderFileMaria(id, file);
  }
  const path = `workOrders/${id}`;
  try {
    await saveDocumentFile(id, file);
    const { chunkCount, previousChunkIds } = await uploadDocumentChunks(
      uid,
      id,
      file,
      'workOrders',
    );
    await updateDoc(doc(db, 'workOrders', id), {
      fileName: clampString(file.name, BLUEPRINT_LIMITS.FirmDocument.fileName.maxLength),
      fileType: clampString(
        file.type || 'application/pdf',
        BLUEPRINT_LIMITS.FirmDocument.fileType.maxLength,
      ),
      fileSize: toNonNegNumber(file.size),
      hasCloudFile: true,
      chunkCount,
      updatedAt: serverTimestamp(),
    });
    if (previousChunkIds.length > 0) {
      await deleteChunkDocs(id, uid, previousChunkIds, 'workOrders');
    }
    notifyFirebaseRefresh('workOrders');
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function downloadWorkOrderFile(
  uid: string,
  entry: Pick<WorkOrder, 'id' | 'fileName' | 'fileType' | 'hasCloudFile' | 'chunkCount'>,
): Promise<{ fileName: string; fileType: string; blob: Blob } | null> {
  const localRec = await getDocumentFile(entry.id);
  if (localRec) {
    return localRec;
  }
  if (IS_MARIADB_MODE) {
    return downloadWorkOrderFileFromMaria({
      id: entry.id,
      fileName: entry.fileName || 'work-order.pdf',
      fileType: entry.fileType || 'application/pdf',
    });
  }
  return downloadDocumentFromCloud(
    uid,
    {
      id: entry.id,
      fileName: entry.fileName || 'work-order.pdf',
      fileType: entry.fileType || 'application/pdf',
    },
    'workOrders',
  );
}

export async function updateWorkOrderStatus(id: string, status: WorkOrderStatus): Promise<void> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return updateWorkOrderStatusMaria(id, status);
  }
  const path = `workOrders/${id}`;
  try {
    await updateDoc(doc(db, 'workOrders', id), {
      status,
      updatedAt: serverTimestamp(),
    });
    notifyFirebaseRefresh('workOrders');
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteWorkOrder(id: string, uid?: string): Promise<void> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return deleteWorkOrderMaria(id);
  }
  const path = `workOrders/${id}`;
  try {
    if (uid) {
      await deleteChunkDocs(id, uid, undefined, 'workOrders');
    }
    await deleteDoc(doc(db, 'workOrders', id));
    await deleteDocumentFile(id);
    notifyFirebaseRefresh('workOrders');
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// -----------------------------------------------------------------------------
// Purchase Order Operations
// -----------------------------------------------------------------------------
export async function createPurchaseOrder(
  uid: string,
  input: Omit<PurchaseOrder, 'id' | 'ownerId'>,
): Promise<string> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return createPurchaseOrderMaria(input);
  }
  const id = makeId('po');
  const path = `purchaseOrders/${id}`;
  try {
    await setDoc(doc(db, 'purchaseOrders', id), {
      ownerId: uid,
      workOrderId: input.workOrderId,
      workOrderNo: clampString(input.workOrderNo, BLUEPRINT_LIMITS.PurchaseOrder.workOrderNo.maxLength),
      poNumber: clampString(input.poNumber, BLUEPRINT_LIMITS.PurchaseOrder.poNumber.maxLength),
      poDate: input.poDate,
      poAmount: toNonNegNumber(input.poAmount),
      description: clampString(input.description, BLUEPRINT_LIMITS.PurchaseOrder.description.maxLength),
      status: input.status,
      ...buildOperatorFields(input),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    notifyFirebaseRefresh('purchaseOrders');
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updatePurchaseOrder(
  id: string,
  input: Pick<PurchaseOrder, 'poNumber' | 'poDate' | 'poAmount' | 'description' | 'status' | 'operatorIds' | 'operatorNames'>,
): Promise<void> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return updatePurchaseOrderMaria(id, input);
  }
  const path = `purchaseOrders/${id}`;
  try {
    await updateDoc(doc(db, 'purchaseOrders', id), {
      poNumber: clampString(input.poNumber, BLUEPRINT_LIMITS.PurchaseOrder.poNumber.maxLength),
      poDate: input.poDate,
      poAmount: toNonNegNumber(input.poAmount),
      description: clampString(input.description, BLUEPRINT_LIMITS.PurchaseOrder.description.maxLength),
      status: input.status,
      ...(input.operatorIds !== undefined || input.operatorNames !== undefined
        ? buildOperatorFields(input)
        : {}),
      updatedAt: serverTimestamp(),
    });
    notifyFirebaseRefresh('purchaseOrders');
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updatePurchaseOrderStatus(id: string, status: PurchaseOrderStatus): Promise<void> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return updatePurchaseOrderStatusMaria(id, status);
  }
  const path = `purchaseOrders/${id}`;
  try {
    await updateDoc(doc(db, 'purchaseOrders', id), {
      status,
      updatedAt: serverTimestamp(),
    });
    notifyFirebaseRefresh('purchaseOrders');
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deletePurchaseOrder(id: string): Promise<void> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return deletePurchaseOrderMaria(id);
  }
  const path = `purchaseOrders/${id}`;
  try {
    await deleteDoc(doc(db, 'purchaseOrders', id));
    notifyFirebaseRefresh('purchaseOrders');
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// -----------------------------------------------------------------------------
// Earnest Money Operations
// -----------------------------------------------------------------------------
export async function createEarnestMoney(
  uid: string,
  input: Omit<EarnestMoney, 'id' | 'ownerId'>,
  file?: File | null,
): Promise<string> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return createEarnestMoneyMaria(input, file);
  }
  const id = makeId('emd');
  const path = `earnestMoney/${id}`;
  const deposited = toNonNegNumber(input.depositedAmount);
  const interestRate = Math.min(100, Math.round(toNonNegNumber(input.interestRate ?? 0) * 100) / 100);
  const withdrawn = Math.min(deposited, toNonNegNumber(input.withdrawnAmount));
  if (!isValidDateStr(input.depositDate) || !isValidOptionalDateStr(input.withdrawalDate)) {
    throw new Error('Invalid date format.');
  }
  if (file) {
    if (file.size > BLUEPRINT_LIMITS.FirmDocument.maxFileBytes) {
      throw new Error('EMD Copy PDF must be 25 MB or less.');
    }
    await saveDocumentFile(id, file);
  }
  let createdParent = false;
  try {
    await setDoc(doc(db, 'earnestMoney', id), {
      ownerId: uid,
      workOrderId: input.workOrderId,
      workOrderNo: clampString(input.workOrderNo, BLUEPRINT_LIMITS.EarnestMoney.workOrderNo.maxLength),
      instrumentNo: clampString(input.instrumentNo, BLUEPRINT_LIMITS.EarnestMoney.instrumentNo.maxLength),
      depositedAmount: deposited,
      interestRate,
      depositDate: input.depositDate,
      withdrawnAmount: withdrawn,
      withdrawalDate: input.withdrawalDate,
      status: input.status,
      remarks: clampString(input.remarks, BLUEPRINT_LIMITS.EarnestMoney.remarks.maxLength),
      fileName: clampString(
        file ? file.name : String(input.fileName ?? ''),
        BLUEPRINT_LIMITS.FirmDocument.fileName.maxLength,
      ),
      fileType: clampString(
        file ? file.type || 'application/pdf' : String(input.fileType ?? ''),
        BLUEPRINT_LIMITS.FirmDocument.fileType.maxLength,
      ),
      fileSize: toNonNegNumber(file ? file.size : input.fileSize ?? 0),
      hasCloudFile: false,
      chunkCount: 0,
      ...buildOperatorFields(input),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    createdParent = true;

    if (file) {
      const { chunkCount } = await uploadDocumentChunks(uid, id, file, 'earnestMoney');
      await updateDoc(doc(db, 'earnestMoney', id), {
        hasCloudFile: true,
        chunkCount,
        updatedAt: serverTimestamp(),
      });
    }
    notifyFirebaseRefresh('earnestMoney');
    return id;
  } catch (error) {
    if (createdParent) {
      try {
        await deleteDoc(doc(db, 'earnestMoney', id));
      } catch {
        // Ignore rollback failure
      }
    }
    if (file) {
      await deleteDocumentFile(id);
    }
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function attachEarnestMoneyFile(
  uid: string,
  id: string,
  file: File,
): Promise<void> {
  assertAdminAccess();
  if (file.size > BLUEPRINT_LIMITS.FirmDocument.maxFileBytes) {
    throw new Error('EMD Copy PDF must be 25 MB or less.');
  }
  if (IS_MARIADB_MODE) {
    return attachEarnestMoneyFileMaria(id, file);
  }
  const path = `earnestMoney/${id}`;
  try {
    await saveDocumentFile(id, file);
    const { chunkCount, previousChunkIds } = await uploadDocumentChunks(
      uid,
      id,
      file,
      'earnestMoney',
    );
    await updateDoc(doc(db, 'earnestMoney', id), {
      fileName: clampString(file.name, BLUEPRINT_LIMITS.FirmDocument.fileName.maxLength),
      fileType: clampString(
        file.type || 'application/pdf',
        BLUEPRINT_LIMITS.FirmDocument.fileType.maxLength,
      ),
      fileSize: toNonNegNumber(file.size),
      hasCloudFile: true,
      chunkCount,
      updatedAt: serverTimestamp(),
    });
    if (previousChunkIds.length > 0) {
      await deleteChunkDocs(id, uid, previousChunkIds, 'earnestMoney');
    }
    notifyFirebaseRefresh('earnestMoney');
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function downloadEarnestMoneyFile(
  uid: string,
  entry: Pick<EarnestMoney, 'id' | 'fileName' | 'fileType' | 'hasCloudFile' | 'chunkCount'>,
): Promise<{ fileName: string; fileType: string; blob: Blob } | null> {
  const localRec = await getDocumentFile(entry.id);
  if (localRec) {
    return localRec;
  }
  if (IS_MARIADB_MODE) {
    return downloadEarnestMoneyFileFromMaria({
      id: entry.id,
      fileName: entry.fileName || 'emd-copy.pdf',
      fileType: entry.fileType || 'application/pdf',
    });
  }
  return downloadDocumentFromCloud(
    uid,
    {
      id: entry.id,
      fileName: entry.fileName || 'emd-copy.pdf',
      fileType: entry.fileType || 'application/pdf',
    },
    'earnestMoney',
  );
}

export async function recordEarnestWithdrawal(
  id: string,
  input: {
    withdrawnAmount: number;
    withdrawalDate: string;
    status: EarnestMoneyStatus;
    remarks: string;
  },
): Promise<void> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return recordEarnestWithdrawalMaria(id, input);
  }
  const path = `earnestMoney/${id}`;
  try {
    await updateDoc(doc(db, 'earnestMoney', id), {
      withdrawnAmount: toNonNegNumber(input.withdrawnAmount),
      withdrawalDate: input.withdrawalDate,
      status: input.status,
      remarks: clampString(input.remarks, BLUEPRINT_LIMITS.EarnestMoney.remarks.maxLength),
      updatedAt: serverTimestamp(),
    });
    notifyFirebaseRefresh('earnestMoney');
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteEarnestMoney(id: string, uid?: string): Promise<void> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return deleteEarnestMoneyMaria(id);
  }
  const path = `earnestMoney/${id}`;
  try {
    if (uid) {
      await deleteChunkDocs(id, uid, undefined, 'earnestMoney');
    }
    await deleteDoc(doc(db, 'earnestMoney', id));
    await deleteDocumentFile(id);
    notifyFirebaseRefresh('earnestMoney');
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// -----------------------------------------------------------------------------
// Security Deposit Operations
// -----------------------------------------------------------------------------
export async function createSecurityDeposit(
  uid: string,
  input: Omit<SecurityDeposit, 'id' | 'ownerId' | 'securityAmount'>,
): Promise<string> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return createSecurityDepositMaria(input);
  }
  const id = makeId('sd');
  const path = `securityDeposits/${id}`;
  const totalBillValue = toNonNegNumber(input.totalBillValue);
  const securityAmount = calculateSecurityAmount(totalBillValue);
  if (
    !isValidOptionalDateStr(input.commencementDate) ||
    !isValidOptionalDateStr(input.completionDate) ||
    !isValidOptionalDateStr(input.cbDate)
  ) {
    throw new Error('Dates must use YYYY-MM-DD format.');
  }
  try {
    await setDoc(doc(db, 'securityDeposits', id), {
      ownerId: uid,
      workOrderId: input.workOrderId,
      workOrderNo: clampString(input.workOrderNo, BLUEPRINT_LIMITS.SecurityDeposit.workOrderNo.maxLength),
      poId: input.poId,
      poNumber: clampString(input.poNumber, BLUEPRINT_LIMITS.SecurityDeposit.poNumber.maxLength),
      circleName: coerceCircleName(input.circleName),
      subDivisionName: clampString(
        input.subDivisionName,
        BLUEPRINT_LIMITS.SecurityDeposit.subDivisionName.maxLength,
      ),
      commencementDate: input.commencementDate,
      completionDate: input.completionDate,
      cbNo: clampString(input.cbNo, BLUEPRINT_LIMITS.SecurityDeposit.cbNo.maxLength),
      cbDate: input.cbDate,
      mbPageNo: clampString(input.mbPageNo, BLUEPRINT_LIMITS.SecurityDeposit.mbPageNo.maxLength),
      totalBillValue,
      securityAmount,
      status: input.status,
      remarks: clampString(input.remarks, BLUEPRINT_LIMITS.SecurityDeposit.remarks.maxLength),
      ...buildOperatorFields(input),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    notifyFirebaseRefresh('securityDeposits');
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateSecurityDepositStatus(
  id: string,
  status: SecurityDepositStatus,
  remarks: string,
): Promise<void> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return updateSecurityDepositStatusMaria(id, status, remarks);
  }
  const path = `securityDeposits/${id}`;
  try {
    await updateDoc(doc(db, 'securityDeposits', id), {
      status,
      remarks: clampString(remarks, BLUEPRINT_LIMITS.SecurityDeposit.remarks.maxLength),
      updatedAt: serverTimestamp(),
    });
    notifyFirebaseRefresh('securityDeposits');
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateSecurityDeposit(
  id: string,
  input: Omit<SecurityDeposit, 'id' | 'ownerId' | 'securityAmount'>,
): Promise<void> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return updateSecurityDepositMaria(id, input);
  }
  const path = `securityDeposits/${id}`;
  const totalBillValue = toNonNegNumber(input.totalBillValue);
  const securityAmount = calculateSecurityAmount(totalBillValue);
  if (
    !isValidOptionalDateStr(input.commencementDate) ||
    !isValidOptionalDateStr(input.completionDate) ||
    !isValidOptionalDateStr(input.cbDate)
  ) {
    throw new Error('Dates must use YYYY-MM-DD format.');
  }
  try {
    await updateDoc(doc(db, 'securityDeposits', id), {
      workOrderId: input.workOrderId,
      workOrderNo: clampString(input.workOrderNo, BLUEPRINT_LIMITS.SecurityDeposit.workOrderNo.maxLength),
      poId: input.poId,
      poNumber: clampString(input.poNumber, BLUEPRINT_LIMITS.SecurityDeposit.poNumber.maxLength),
      circleName: coerceCircleName(input.circleName),
      subDivisionName: clampString(
        input.subDivisionName,
        BLUEPRINT_LIMITS.SecurityDeposit.subDivisionName.maxLength,
      ),
      commencementDate: input.commencementDate,
      completionDate: input.completionDate,
      cbNo: clampString(input.cbNo, BLUEPRINT_LIMITS.SecurityDeposit.cbNo.maxLength),
      cbDate: input.cbDate,
      mbPageNo: clampString(input.mbPageNo, BLUEPRINT_LIMITS.SecurityDeposit.mbPageNo.maxLength),
      totalBillValue,
      securityAmount,
      status: input.status,
      remarks: clampString(input.remarks, BLUEPRINT_LIMITS.SecurityDeposit.remarks.maxLength),
      ...(input.operatorIds !== undefined || input.operatorNames !== undefined
        ? buildOperatorFields(input)
        : {}),
      instrumentNo: deleteField(),
      depositType: deleteField(),
      depositedAmount: deleteField(),
      depositDate: deleteField(),
      withdrawnAmount: deleteField(),
      withdrawalDate: deleteField(),
      maturityDate: deleteField(),
      updatedAt: serverTimestamp(),
    });
    notifyFirebaseRefresh('securityDeposits');
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteSecurityDeposit(id: string): Promise<void> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return deleteSecurityDepositMaria(id);
  }
  const path = `securityDeposits/${id}`;
  try {
    await deleteDoc(doc(db, 'securityDeposits', id));
    notifyFirebaseRefresh('securityDeposits');
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// -----------------------------------------------------------------------------
// Inventory Operations
// -----------------------------------------------------------------------------
export async function createInventoryItem(
  uid: string,
  input: Omit<InventoryItem, 'id' | 'ownerId'>,
): Promise<string> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return createInventoryItemMaria(input);
  }
  const id = makeId('inv');
  const path = `inventoryItems/${id}`;
  try {
    await setDoc(doc(db, 'inventoryItems', id), {
      ownerId: uid,
      sku: clampString(input.sku, BLUEPRINT_LIMITS.InventoryItem.sku.maxLength),
      name: clampString(input.name, BLUEPRINT_LIMITS.InventoryItem.name.maxLength),
      category: clampString(input.category, BLUEPRINT_LIMITS.InventoryItem.category.maxLength),
      unit: clampString(input.unit, BLUEPRINT_LIMITS.InventoryItem.unit.maxLength),
      quantity: toNonNegNumber(input.quantity),
      minThreshold: toNonNegNumber(input.minThreshold),
      unitCost: toNonNegNumber(input.unitCost),
      workOrderNo: clampString(input.workOrderNo, BLUEPRINT_LIMITS.InventoryItem.workOrderNo.maxLength),
      lastUpdatedDate: input.lastUpdatedDate,
      ...buildOperatorFields(input),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    notifyFirebaseRefresh('inventoryItems');
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateInventoryItem(
  id: string,
  input: Omit<InventoryItem, 'id' | 'ownerId'>,
): Promise<void> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return updateInventoryItemMaria(id, input);
  }
  const path = `inventoryItems/${id}`;
  try {
    await updateDoc(doc(db, 'inventoryItems', id), {
      sku: clampString(input.sku, BLUEPRINT_LIMITS.InventoryItem.sku.maxLength),
      name: clampString(input.name, BLUEPRINT_LIMITS.InventoryItem.name.maxLength),
      category: clampString(input.category, BLUEPRINT_LIMITS.InventoryItem.category.maxLength),
      unit: clampString(input.unit, BLUEPRINT_LIMITS.InventoryItem.unit.maxLength),
      quantity: toNonNegNumber(input.quantity),
      minThreshold: toNonNegNumber(input.minThreshold),
      unitCost: toNonNegNumber(input.unitCost),
      workOrderNo: clampString(input.workOrderNo, BLUEPRINT_LIMITS.InventoryItem.workOrderNo.maxLength),
      lastUpdatedDate: input.lastUpdatedDate,
      ...(input.operatorIds !== undefined || input.operatorNames !== undefined
        ? buildOperatorFields(input)
        : {}),
      updatedAt: serverTimestamp(),
    });
    notifyFirebaseRefresh('inventoryItems');
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function adjustInventoryQuantity(id: string, nextQuantity: number): Promise<void> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return adjustInventoryQuantityMaria(id, nextQuantity);
  }
  const path = `inventoryItems/${id}`;
  try {
    await updateDoc(doc(db, 'inventoryItems', id), {
      quantity: toNonNegNumber(nextQuantity),
      lastUpdatedDate: todayIsoDate(),
      updatedAt: serverTimestamp(),
    });
    notifyFirebaseRefresh('inventoryItems');
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteInventoryItem(id: string): Promise<void> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return deleteInventoryItemMaria(id);
  }
  const path = `inventoryItems/${id}`;
  try {
    await deleteDoc(doc(db, 'inventoryItems', id));
    notifyFirebaseRefresh('inventoryItems');
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// -----------------------------------------------------------------------------
// Labour Payment Operations
// -----------------------------------------------------------------------------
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
    throw new Error(
      `At most ${BLUEPRINT_LIMITS.LabourPayment.maxBalancePayments} balance payment entries are allowed per record.`,
    );
  }
  const balancePayments: BalancePaymentEntry[] = [];
  for (const entry of rawEntries) {
    const amount = toNonNegNumber(entry.amount);
    if (amount <= 0) {
      throw new Error('Each balance payment amount must be greater than zero.');
    }
    if (!isValidDateStr(entry.paymentDate)) {
      throw new Error('Each balance payment must have a valid YYYY-MM-DD date.');
    }
    const paymentMode =
      entry.paymentMode && BLUEPRINT_LIMITS.LabourPayment.paymentModes.includes(entry.paymentMode)
        ? entry.paymentMode
        : undefined;
    const bankAccountId = clampString(
      String(entry.bankAccountId ?? ''),
      BLUEPRINT_LIMITS.id.maxLength,
    );
    const bankAccountName = bankAccountId
      ? clampString(String(entry.bankAccountName ?? ''), 160)
      : '';
    balancePayments.push({
      amount,
      paymentDate: entry.paymentDate,
      voucherNo: clampString(
        entry.voucherNo,
        BLUEPRINT_LIMITS.LabourPayment.balanceVoucherNo.maxLength,
      ),
      ...(paymentMode ? { paymentMode } : {}),
      ...(bankAccountId ? { bankAccountId } : {}),
      ...(bankAccountName ? { bankAccountName } : {}),
    });
  }
  const balancePaidAmount = Math.round(
    balancePayments.reduce((sum, e) => sum + e.amount, 0) * 100,
  ) / 100;
  if (balancePaidAmount > maxBalancePayable + 0.001) {
    throw new Error('Total balance payments cannot exceed remaining balance.');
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

export async function createLabourPayment(
  uid: string,
  input: Omit<LabourPayment, 'id' | 'ownerId'>,
): Promise<string> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return createLabourPaymentMaria(input);
  }
  if (!isValidDateStr(input.paymentDate)) {
    throw new Error('Payment Date must be a valid YYYY-MM-DD date.');
  }
  const id = makeId('lab');
  const path = `labourPayments/${id}`;
  const totalAmount = toNonNegNumber(input.totalAmount);
  const initialPaid = Math.min(totalAmount, toNonNegNumber(input.initialPaid));
  const maxBalancePayable = Math.max(0, Math.round((totalAmount - initialPaid) * 100) / 100);
  const {
    balancePayments,
    balancePaidAmount,
    balancePaymentDate,
    balanceVoucherNo,
  } = sanitizeBalancePayments(input.balancePayments ?? [], maxBalancePayable);
  if (!isValidOptionalDateStr(balancePaymentDate)) {
    throw new Error('Balance Paid Date must be a valid YYYY-MM-DD date.');
  }
  const netPaid = Math.round((initialPaid + balancePaidAmount) * 100) / 100;
  const balanceAmount = Math.max(0, Math.round((totalAmount - netPaid) * 100) / 100);
  const bankAccountId = clampString(String(input.bankAccountId ?? ''), BLUEPRINT_LIMITS.id.maxLength);
  const bankAccountName = bankAccountId
    ? clampString(String(input.bankAccountName ?? ''), 160)
    : '';
  try {
    await setDoc(doc(db, 'labourPayments', id), {
      ownerId: uid,
      workOrderId: input.workOrderId,
      workOrderNo: clampString(input.workOrderNo, BLUEPRINT_LIMITS.LabourPayment.workOrderNo.maxLength),
      workerName: clampString(input.workerName, BLUEPRINT_LIMITS.LabourPayment.workerName.maxLength),
      trade: clampString(input.trade, BLUEPRINT_LIMITS.LabourPayment.trade.maxLength),
      paymentDate: input.paymentDate,
      daysWorked: toNonNegNumber(input.daysWorked),
      dailyRate: toNonNegNumber(input.dailyRate),
      deductions: toNonNegNumber(input.deductions),
      totalAmount,
      initialPaid,
      balancePaidAmount,
      balancePaymentDate,
      balanceVoucherNo,
      balancePayments,
      netPaid,
      balanceAmount,
      paymentMode: input.paymentMode,
      bankAccountId,
      bankAccountName,
      voucherNo: clampString(input.voucherNo, BLUEPRINT_LIMITS.LabourPayment.voucherNo.maxLength),
      ...buildOperatorFields(input),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    notifyFirebaseRefresh('labourPayments');
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateLabourPayment(
  id: string,
  input: Omit<LabourPayment, 'id' | 'ownerId' | 'workOrderId' | 'workOrderNo'>,
): Promise<void> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return updateLabourPaymentMaria(id, input);
  }
  if (!isValidDateStr(input.paymentDate)) {
    throw new Error('Payment Date must be a valid YYYY-MM-DD date.');
  }
  const path = `labourPayments/${id}`;
  const totalAmount = toNonNegNumber(input.totalAmount);
  const initialPaid = Math.min(totalAmount, toNonNegNumber(input.initialPaid));
  const maxBalancePayable = Math.max(0, Math.round((totalAmount - initialPaid) * 100) / 100);
  const {
    balancePayments,
    balancePaidAmount,
    balancePaymentDate,
    balanceVoucherNo,
  } = sanitizeBalancePayments(input.balancePayments ?? [], maxBalancePayable);
  if (!isValidOptionalDateStr(balancePaymentDate)) {
    throw new Error('Balance Paid Date must be a valid YYYY-MM-DD date.');
  }
  const netPaid = Math.round((initialPaid + balancePaidAmount) * 100) / 100;
  const balanceAmount = Math.max(0, Math.round((totalAmount - netPaid) * 100) / 100);
  const bankAccountId = clampString(String(input.bankAccountId ?? ''), BLUEPRINT_LIMITS.id.maxLength);
  const bankAccountName = bankAccountId
    ? clampString(String(input.bankAccountName ?? ''), 160)
    : '';
  try {
    await updateDoc(doc(db, 'labourPayments', id), {
      workerName: clampString(input.workerName, BLUEPRINT_LIMITS.LabourPayment.workerName.maxLength),
      trade: clampString(input.trade, BLUEPRINT_LIMITS.LabourPayment.trade.maxLength),
      paymentDate: input.paymentDate,
      daysWorked: toNonNegNumber(input.daysWorked),
      dailyRate: toNonNegNumber(input.dailyRate),
      deductions: toNonNegNumber(input.deductions),
      totalAmount,
      initialPaid,
      balancePaidAmount,
      balancePaymentDate,
      balanceVoucherNo,
      balancePayments,
      netPaid,
      balanceAmount,
      paymentMode: input.paymentMode,
      bankAccountId,
      bankAccountName,
      voucherNo: clampString(input.voucherNo, BLUEPRINT_LIMITS.LabourPayment.voucherNo.maxLength),
      ...(input.operatorIds !== undefined || input.operatorNames !== undefined
        ? buildOperatorFields(input)
        : {}),
      updatedAt: serverTimestamp(),
    });
    notifyFirebaseRefresh('labourPayments');
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteLabourPayment(id: string): Promise<void> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return deleteLabourPaymentMaria(id);
  }
  const path = `labourPayments/${id}`;
  try {
    await deleteDoc(doc(db, 'labourPayments', id));
    notifyFirebaseRefresh('labourPayments');
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// -----------------------------------------------------------------------------
// Vendor & Vendor Transaction Operations
// -----------------------------------------------------------------------------
export async function createVendor(
  uid: string,
  input: Omit<Vendor, 'id' | 'ownerId'>,
): Promise<string> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return createVendorMaria(input);
  }
  const id = makeId('ven');
  const path = `vendors/${id}`;
  try {
    await setDoc(doc(db, 'vendors', id), {
      ownerId: uid,
      vendorName: clampString(input.vendorName, BLUEPRINT_LIMITS.Vendor.vendorName.maxLength),
      contactPerson: clampString(input.contactPerson, BLUEPRINT_LIMITS.Vendor.contactPerson.maxLength),
      phone: clampString(input.phone, BLUEPRINT_LIMITS.Vendor.phone.maxLength),
      category: clampString(input.category, BLUEPRINT_LIMITS.Vendor.category.maxLength),
      gstOrTaxId: clampString(input.gstOrTaxId, BLUEPRINT_LIMITS.Vendor.gstOrTaxId.maxLength),
      openingBalance: toNonNegNumber(input.openingBalance),
      ...buildOperatorFields(input),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    notifyFirebaseRefresh('vendors');
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateVendor(
  id: string,
  input: Omit<Vendor, 'id' | 'ownerId'>,
): Promise<void> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return updateVendorMaria(id, input);
  }
  const path = `vendors/${id}`;
  try {
    await updateDoc(doc(db, 'vendors', id), {
      vendorName: clampString(input.vendorName, BLUEPRINT_LIMITS.Vendor.vendorName.maxLength),
      contactPerson: clampString(input.contactPerson, BLUEPRINT_LIMITS.Vendor.contactPerson.maxLength),
      phone: clampString(input.phone, BLUEPRINT_LIMITS.Vendor.phone.maxLength),
      category: clampString(input.category, BLUEPRINT_LIMITS.Vendor.category.maxLength),
      gstOrTaxId: clampString(input.gstOrTaxId, BLUEPRINT_LIMITS.Vendor.gstOrTaxId.maxLength),
      openingBalance: toNonNegNumber(input.openingBalance),
      ...(input.operatorIds !== undefined || input.operatorNames !== undefined
        ? buildOperatorFields(input)
        : {}),
      updatedAt: serverTimestamp(),
    });
    notifyFirebaseRefresh('vendors');
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteVendor(id: string): Promise<void> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return deleteVendorMaria(id);
  }
  const path = `vendors/${id}`;
  try {
    await deleteDoc(doc(db, 'vendors', id));
    notifyFirebaseRefresh('vendors');
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function createVendorTransaction(
  uid: string,
  input: Omit<VendorTransaction, 'id' | 'ownerId'>,
): Promise<string> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return createVendorTransactionMaria(input);
  }
  const id = makeId('vtx');
  const path = `vendorTransactions/${id}`;
  const isPurchase = input.txType === 'Purchase';
  const purchaseGst = isPurchase
    ? input.amount > 0
      ? computeVendorPurchaseFromTotal(input.amount)
      : computeVendorPurchaseGst(input.baseAmount)
    : null;
  const amount = Math.max(0.01, toNonNegNumber(isPurchase ? purchaseGst!.totalAmount : input.amount));
  const baseAmount = isPurchase ? purchaseGst!.baseAmount : 0;
  const gstAmount = isPurchase ? purchaseGst!.gstAmount : 0;
  const bankAccountId = isPurchase
    ? ''
    : clampString(String(input.bankAccountId ?? ''), BLUEPRINT_LIMITS.id.maxLength);
  const bankAccountName = bankAccountId
    ? clampString(String(input.bankAccountName ?? ''), 160)
    : '';
  const projectExpenseId = clampString(
    String(input.projectExpenseId ?? ''),
    BLUEPRINT_LIMITS.VendorTransaction.projectExpenseId.maxLength,
  );
  try {
    await setDoc(doc(db, 'vendorTransactions', id), {
      ownerId: uid,
      vendorId: input.vendorId,
      vendorName: clampString(input.vendorName, BLUEPRINT_LIMITS.VendorTransaction.vendorName.maxLength),
      workOrderNo: clampString(input.workOrderNo, BLUEPRINT_LIMITS.VendorTransaction.workOrderNo.maxLength),
      txType: input.txType,
      txDate: input.txDate,
      amount,
      baseAmount,
      gstAmount,
      referenceNo: clampString(input.referenceNo, BLUEPRINT_LIMITS.VendorTransaction.referenceNo.maxLength),
      paymentMode: clampString(input.paymentMode, BLUEPRINT_LIMITS.VendorTransaction.paymentMode.maxLength),
      bankAccountId,
      bankAccountName,
      ...(projectExpenseId ? { projectExpenseId } : {}),
      description: clampString(input.description, BLUEPRINT_LIMITS.VendorTransaction.description.maxLength),
      ...buildOperatorFields(input),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    notifyFirebaseRefresh('vendorTransactions');
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateVendorTransaction(
  id: string,
  input: Pick<
    VendorTransaction,
    | 'workOrderNo'
    | 'txType'
    | 'txDate'
    | 'amount'
    | 'baseAmount'
    | 'gstAmount'
    | 'referenceNo'
    | 'paymentMode'
    | 'bankAccountId'
    | 'bankAccountName'
    | 'description'
    | 'operatorIds'
    | 'operatorNames'
  > & { projectExpenseId?: string },
): Promise<void> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return updateVendorTransactionMaria(id, input);
  }
  const path = `vendorTransactions/${id}`;
  const isPurchase = input.txType === 'Purchase';
  const purchaseGst = isPurchase
    ? input.amount > 0
      ? computeVendorPurchaseFromTotal(input.amount)
      : computeVendorPurchaseGst(input.baseAmount)
    : null;
  const amount = Math.max(0.01, toNonNegNumber(isPurchase ? purchaseGst!.totalAmount : input.amount));
  const baseAmount = isPurchase ? purchaseGst!.baseAmount : 0;
  const gstAmount = isPurchase ? purchaseGst!.gstAmount : 0;
  const bankAccountId = isPurchase
    ? ''
    : clampString(String(input.bankAccountId ?? ''), BLUEPRINT_LIMITS.id.maxLength);
  const bankAccountName = bankAccountId
    ? clampString(String(input.bankAccountName ?? ''), 160)
    : '';
  const hasProjectExpenseId = Object.prototype.hasOwnProperty.call(input, 'projectExpenseId');
  const projectExpenseId = hasProjectExpenseId
    ? clampString(
        String(input.projectExpenseId ?? ''),
        BLUEPRINT_LIMITS.VendorTransaction.projectExpenseId.maxLength,
      )
    : undefined;
  try {
    await updateDoc(doc(db, 'vendorTransactions', id), {
      workOrderNo: clampString(input.workOrderNo, BLUEPRINT_LIMITS.VendorTransaction.workOrderNo.maxLength),
      txType: input.txType,
      txDate: input.txDate,
      amount,
      baseAmount,
      gstAmount,
      referenceNo: clampString(input.referenceNo, BLUEPRINT_LIMITS.VendorTransaction.referenceNo.maxLength),
      paymentMode: clampString(input.paymentMode, BLUEPRINT_LIMITS.VendorTransaction.paymentMode.maxLength),
      bankAccountId,
      bankAccountName,
      ...(hasProjectExpenseId ? { projectExpenseId } : {}),
      description: clampString(input.description, BLUEPRINT_LIMITS.VendorTransaction.description.maxLength),
      ...(input.operatorIds !== undefined || input.operatorNames !== undefined
        ? buildOperatorFields(input)
        : {}),
      updatedAt: serverTimestamp(),
    });
    notifyFirebaseRefresh('vendorTransactions');
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteVendorTransaction(id: string): Promise<void> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return deleteVendorTransactionMaria(id);
  }
  const path = `vendorTransactions/${id}`;
  try {
    await deleteDoc(doc(db, 'vendorTransactions', id));
    notifyFirebaseRefresh('vendorTransactions');
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// -----------------------------------------------------------------------------
// Project Expense Operations
// -----------------------------------------------------------------------------
export async function createProjectExpense(
  uid: string,
  input: Omit<ProjectExpense, 'id' | 'ownerId'>,
): Promise<string> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return createProjectExpenseMaria(input);
  }
  const id = makeId('exp');
  const path = `projectExpenses/${id}`;
  if (!isValidDateStr(input.expenseDate)) {
    throw new Error('Expense Date must use YYYY-MM-DD format.');
  }
  if (input.status !== 'Paid' && input.status !== 'Unpaid') {
    throw new Error('Expense status must be Paid or Unpaid.');
  }
  const amount = Math.max(0.01, toNonNegNumber(input.amount));
  const paymentMode = coerceProjectExpensePaymentMode(input.paymentMode);
  const bankAccountId =
    paymentMode === 'None'
      ? ''
      : clampString(String(input.bankAccountId ?? ''), BLUEPRINT_LIMITS.id.maxLength);
  const bankAccountName = bankAccountId
    ? clampString(String(input.bankAccountName ?? ''), 160)
    : '';
  const loanId = clampString(String(input.loanId ?? ''), BLUEPRINT_LIMITS.ProjectExpense.loanId.maxLength);
  const borrowerName = loanId
    ? clampString(String(input.borrowerName ?? ''), BLUEPRINT_LIMITS.ProjectExpense.borrowerName.maxLength)
    : '';
  const vendorAllocations = sanitizeProjectExpenseVendorAllocations(input.vendorAllocations);
  try {
    await setDoc(doc(db, 'projectExpenses', id), {
      ownerId: uid,
      workOrderId: input.workOrderId,
      workOrderNo: clampString(input.workOrderNo, BLUEPRINT_LIMITS.ProjectExpense.workOrderNo.maxLength),
      expenseDate: input.expenseDate,
      category: clampString(input.category, BLUEPRINT_LIMITS.ProjectExpense.category.maxLength),
      title: clampString(input.title, BLUEPRINT_LIMITS.ProjectExpense.title.maxLength),
      paidTo: clampString(input.paidTo, BLUEPRINT_LIMITS.ProjectExpense.paidTo.maxLength),
      amount,
      paymentMode,
      bankAccountId,
      bankAccountName,
      loanId,
      borrowerName,
      vendorAllocations,
      status: input.status,
      voucherNo: clampString(input.voucherNo, BLUEPRINT_LIMITS.ProjectExpense.voucherNo.maxLength),
      remarks: clampString(input.remarks, BLUEPRINT_LIMITS.ProjectExpense.remarks.maxLength),
      ...buildOperatorFields(input),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    notifyFirebaseRefresh('projectExpenses');
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateProjectExpense(
  id: string,
  input: Omit<ProjectExpense, 'id' | 'ownerId'>,
): Promise<void> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return updateProjectExpenseMaria(id, input);
  }
  const path = `projectExpenses/${id}`;
  if (!isValidDateStr(input.expenseDate)) {
    throw new Error('Expense Date must use YYYY-MM-DD format.');
  }
  if (input.status !== 'Paid' && input.status !== 'Unpaid') {
    throw new Error('Expense status must be Paid or Unpaid.');
  }
  const amount = Math.max(0.01, toNonNegNumber(input.amount));
  const paymentMode = coerceProjectExpensePaymentMode(input.paymentMode);
  const bankAccountId =
    paymentMode === 'None'
      ? ''
      : clampString(String(input.bankAccountId ?? ''), BLUEPRINT_LIMITS.id.maxLength);
  const bankAccountName = bankAccountId
    ? clampString(String(input.bankAccountName ?? ''), 160)
    : '';
  const loanId = clampString(String(input.loanId ?? ''), BLUEPRINT_LIMITS.ProjectExpense.loanId.maxLength);
  const borrowerName = loanId
    ? clampString(String(input.borrowerName ?? ''), BLUEPRINT_LIMITS.ProjectExpense.borrowerName.maxLength)
    : '';
  const vendorAllocations = sanitizeProjectExpenseVendorAllocations(input.vendorAllocations);
  try {
    await updateDoc(doc(db, 'projectExpenses', id), {
      workOrderId: input.workOrderId,
      workOrderNo: clampString(input.workOrderNo, BLUEPRINT_LIMITS.ProjectExpense.workOrderNo.maxLength),
      expenseDate: input.expenseDate,
      category: clampString(input.category, BLUEPRINT_LIMITS.ProjectExpense.category.maxLength),
      title: clampString(input.title, BLUEPRINT_LIMITS.ProjectExpense.title.maxLength),
      paidTo: clampString(input.paidTo, BLUEPRINT_LIMITS.ProjectExpense.paidTo.maxLength),
      amount,
      paymentMode,
      bankAccountId,
      bankAccountName,
      loanId,
      borrowerName,
      vendorAllocations,
      status: input.status,
      voucherNo: clampString(input.voucherNo, BLUEPRINT_LIMITS.ProjectExpense.voucherNo.maxLength),
      remarks: clampString(input.remarks, BLUEPRINT_LIMITS.ProjectExpense.remarks.maxLength),
      ...(input.operatorIds !== undefined || input.operatorNames !== undefined
        ? buildOperatorFields(input)
        : {}),
      updatedAt: serverTimestamp(),
    });
    notifyFirebaseRefresh('projectExpenses');
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteProjectExpense(id: string): Promise<void> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return deleteProjectExpenseMaria(id);
  }
  const path = `projectExpenses/${id}`;
  try {
    await deleteDoc(doc(db, 'projectExpenses', id));
    notifyFirebaseRefresh('projectExpenses');
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// -----------------------------------------------------------------------------
// Petty Cash Operations
// -----------------------------------------------------------------------------
export async function createPettyCashEntry(
  uid: string,
  input: Omit<PettyCashEntry, 'id' | 'ownerId'>,
): Promise<string> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return createPettyCashEntryMaria(input);
  }
  const id = makeId('pc');
  const path = `pettyCashEntries/${id}`;
  if (!isValidDateStr(input.entryDate)) {
    throw new Error('Entry Date must use YYYY-MM-DD format.');
  }
  if (input.entryType !== 'Cash In' && input.entryType !== 'Cash Out') {
    throw new Error('Entry type must be Cash In or Cash Out.');
  }
  const amount = Math.max(0.01, toNonNegNumber(input.amount));
  const bankAccountId = clampString(
    String(input.bankAccountId ?? ''),
    BLUEPRINT_LIMITS.id.maxLength,
  );
  const rawBankName = String(input.bankAccountName ?? '').trim();
  const bankAccountName = bankAccountId
    ? clampString(rawBankName, 160)
    : rawBankName === 'Cash' || rawBankName === 'None'
      ? rawBankName
      : '';
  const loanId = clampString(
    String(input.loanId ?? ''),
    BLUEPRINT_LIMITS.PettyCashEntry.loanId.maxLength,
  );
  const borrowerName = loanId
    ? clampString(String(input.borrowerName ?? ''), BLUEPRINT_LIMITS.PettyCashEntry.borrowerName.maxLength)
    : '';
  const operatorId = clampString(
    String(input.operatorId ?? ''),
    BLUEPRINT_LIMITS.PettyCashEntry.operatorId.maxLength,
  );
  const operatorName = clampString(
    String(input.operatorName ?? ''),
    BLUEPRINT_LIMITS.PettyCashEntry.operatorName.maxLength,
  );
  try {
    await setDoc(doc(db, 'pettyCashEntries', id), {
      ownerId: uid,
      entryDate: input.entryDate,
      entryType: input.entryType,
      category: clampString(input.category, BLUEPRINT_LIMITS.PettyCashEntry.category.maxLength),
      title: clampString(input.title, BLUEPRINT_LIMITS.PettyCashEntry.title.maxLength),
      partyName: clampString(input.partyName, BLUEPRINT_LIMITS.PettyCashEntry.partyName.maxLength),
      amount,
      voucherNo: clampString(input.voucherNo, BLUEPRINT_LIMITS.PettyCashEntry.voucherNo.maxLength),
      bankAccountId,
      bankAccountName,
      loanId,
      borrowerName,
      operatorId,
      operatorName,
      ...buildOperatorFields(input),
      remarks: clampString(input.remarks, BLUEPRINT_LIMITS.PettyCashEntry.remarks.maxLength),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    notifyFirebaseRefresh('pettyCashEntries');
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updatePettyCashEntry(
  id: string,
  input: Omit<PettyCashEntry, 'id' | 'ownerId'>,
): Promise<void> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return updatePettyCashEntryMaria(id, input);
  }
  const path = `pettyCashEntries/${id}`;
  if (!isValidDateStr(input.entryDate)) {
    throw new Error('Entry Date must use YYYY-MM-DD format.');
  }
  if (input.entryType !== 'Cash In' && input.entryType !== 'Cash Out') {
    throw new Error('Entry type must be Cash In or Cash Out.');
  }
  const amount = Math.max(0.01, toNonNegNumber(input.amount));
  const bankAccountId = clampString(
    String(input.bankAccountId ?? ''),
    BLUEPRINT_LIMITS.id.maxLength,
  );
  const rawBankName = String(input.bankAccountName ?? '').trim();
  const bankAccountName = bankAccountId
    ? clampString(rawBankName, 160)
    : rawBankName === 'Cash' || rawBankName === 'None'
      ? rawBankName
      : '';
  const loanId = clampString(
    String(input.loanId ?? ''),
    BLUEPRINT_LIMITS.PettyCashEntry.loanId.maxLength,
  );
  const borrowerName = loanId
    ? clampString(String(input.borrowerName ?? ''), BLUEPRINT_LIMITS.PettyCashEntry.borrowerName.maxLength)
    : '';
  const operatorId = clampString(
    String(input.operatorId ?? ''),
    BLUEPRINT_LIMITS.PettyCashEntry.operatorId.maxLength,
  );
  const operatorName = clampString(
    String(input.operatorName ?? ''),
    BLUEPRINT_LIMITS.PettyCashEntry.operatorName.maxLength,
  );
  try {
    await updateDoc(doc(db, 'pettyCashEntries', id), {
      entryDate: input.entryDate,
      entryType: input.entryType,
      category: clampString(input.category, BLUEPRINT_LIMITS.PettyCashEntry.category.maxLength),
      title: clampString(input.title, BLUEPRINT_LIMITS.PettyCashEntry.title.maxLength),
      partyName: clampString(input.partyName, BLUEPRINT_LIMITS.PettyCashEntry.partyName.maxLength),
      amount,
      voucherNo: clampString(input.voucherNo, BLUEPRINT_LIMITS.PettyCashEntry.voucherNo.maxLength),
      bankAccountId,
      bankAccountName,
      loanId,
      borrowerName,
      operatorId,
      operatorName,
      ...(input.operatorIds !== undefined || input.operatorNames !== undefined
        ? buildOperatorFields(input)
        : {}),
      remarks: clampString(input.remarks, BLUEPRINT_LIMITS.PettyCashEntry.remarks.maxLength),
      updatedAt: serverTimestamp(),
    });
    notifyFirebaseRefresh('pettyCashEntries');
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deletePettyCashEntry(id: string): Promise<void> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return deletePettyCashEntryMaria(id);
  }
  const path = `pettyCashEntries/${id}`;
  try {
    await deleteDoc(doc(db, 'pettyCashEntries', id));
    notifyFirebaseRefresh('pettyCashEntries');
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// -----------------------------------------------------------------------------
// GST Payment Operations
// -----------------------------------------------------------------------------
export async function createGstPayment(
  uid: string,
  input: Omit<GstPayment, 'id' | 'ownerId'>,
): Promise<string> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return createGstPaymentMaria(input);
  }
  const id = makeId('gstp');
  const path = `gstPayments/${id}`;
  if (!isValidDateStr(input.paymentDate)) {
    throw new Error('Payment Date must use YYYY-MM-DD format.');
  }
  const amount = Math.max(0.01, toNonNegNumber(input.amount));
  const bankAccountId = clampString(String(input.bankAccountId ?? ''), BLUEPRINT_LIMITS.id.maxLength);
  const bankAccountName = bankAccountId
    ? clampString(String(input.bankAccountName ?? ''), 160)
    : '';
  try {
    await setDoc(doc(db, 'gstPayments', id), {
      ownerId: uid,
      workOrderId: input.workOrderId,
      workOrderNo: clampString(input.workOrderNo, BLUEPRINT_LIMITS.GstPayment.workOrderNo.maxLength),
      paymentDate: input.paymentDate,
      amount,
      paymentMode: input.paymentMode,
      bankAccountId,
      bankAccountName,
      challanNo: clampString(input.challanNo, BLUEPRINT_LIMITS.GstPayment.challanNo.maxLength),
      remarks: clampString(input.remarks, BLUEPRINT_LIMITS.GstPayment.remarks.maxLength),
      ...buildOperatorFields(input),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    notifyFirebaseRefresh('gstPayments');
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateGstPayment(
  id: string,
  input: Omit<GstPayment, 'id' | 'ownerId'>,
): Promise<void> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return updateGstPaymentMaria(id, input);
  }
  const path = `gstPayments/${id}`;
  if (!isValidDateStr(input.paymentDate)) {
    throw new Error('Payment Date must use YYYY-MM-DD format.');
  }
  const amount = Math.max(0.01, toNonNegNumber(input.amount));
  const bankAccountId = clampString(String(input.bankAccountId ?? ''), BLUEPRINT_LIMITS.id.maxLength);
  const bankAccountName = bankAccountId
    ? clampString(String(input.bankAccountName ?? ''), 160)
    : '';
  try {
    await updateDoc(doc(db, 'gstPayments', id), {
      workOrderId: input.workOrderId,
      workOrderNo: clampString(input.workOrderNo, BLUEPRINT_LIMITS.GstPayment.workOrderNo.maxLength),
      paymentDate: input.paymentDate,
      amount,
      paymentMode: input.paymentMode,
      bankAccountId,
      bankAccountName,
      challanNo: clampString(input.challanNo, BLUEPRINT_LIMITS.GstPayment.challanNo.maxLength),
      remarks: clampString(input.remarks, BLUEPRINT_LIMITS.GstPayment.remarks.maxLength),
      ...(input.operatorIds !== undefined || input.operatorNames !== undefined
        ? buildOperatorFields(input)
        : {}),
      updatedAt: serverTimestamp(),
    });
    notifyFirebaseRefresh('gstPayments');
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteGstPayment(id: string): Promise<void> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return deleteGstPaymentMaria(id);
  }
  const path = `gstPayments/${id}`;
  try {
    await deleteDoc(doc(db, 'gstPayments', id));
    notifyFirebaseRefresh('gstPayments');
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// -----------------------------------------------------------------------------
// GST TDS Portal Receipt Operations (1% CGST + 1% SGST from APDCL Invoices)
// -----------------------------------------------------------------------------
export async function createGstTdsReceipt(
  uid: string,
  input: Omit<GstTdsReceipt, 'id' | 'ownerId'>,
): Promise<string> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return createGstTdsReceiptMaria(input);
  }
  const id = makeId('gtds');
  const path = `gstTdsReceipts/${id}`;
  if (!isValidDateStr(input.receivedDate)) {
    throw new Error('Received Date must use YYYY-MM-DD format.');
  }
  const cgstTdsAmount = toNonNegNumber(input.cgstTdsAmount);
  const sgstTdsAmount = toNonNegNumber(input.sgstTdsAmount);
  const amount = Math.round((cgstTdsAmount + sgstTdsAmount) * 100) / 100;
  if (amount <= 0) {
    throw new Error('1% CGST + 1% SGST total amount must be greater than zero.');
  }
  try {
    await setDoc(doc(db, 'gstTdsReceipts', id), {
      ownerId: uid,
      workOrderId: clampString(input.workOrderId, BLUEPRINT_LIMITS.id.maxLength),
      workOrderNo: clampString(input.workOrderNo, BLUEPRINT_LIMITS.GstTdsReceipt.workOrderNo.maxLength),
      invoiceId: clampString(input.invoiceId, BLUEPRINT_LIMITS.id.maxLength),
      invoiceNo: clampString(input.invoiceNo, BLUEPRINT_LIMITS.GstTdsReceipt.invoiceNo.maxLength),
      receivedDate: input.receivedDate,
      cgstTdsAmount,
      sgstTdsAmount,
      amount,
      portalReferenceNo: clampString(
        input.portalReferenceNo,
        BLUEPRINT_LIMITS.GstTdsReceipt.portalReferenceNo.maxLength,
      ),
      remarks: clampString(input.remarks, BLUEPRINT_LIMITS.GstTdsReceipt.remarks.maxLength),
      ...buildOperatorFields(input),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    notifyFirebaseRefresh('gstTdsReceipts');
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateGstTdsReceipt(
  id: string,
  input: Omit<GstTdsReceipt, 'id' | 'ownerId'>,
): Promise<void> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return updateGstTdsReceiptMaria(id, input);
  }
  const path = `gstTdsReceipts/${id}`;
  if (!isValidDateStr(input.receivedDate)) {
    throw new Error('Received Date must use YYYY-MM-DD format.');
  }
  const cgstTdsAmount = toNonNegNumber(input.cgstTdsAmount);
  const sgstTdsAmount = toNonNegNumber(input.sgstTdsAmount);
  const amount = Math.round((cgstTdsAmount + sgstTdsAmount) * 100) / 100;
  if (amount <= 0) {
    throw new Error('1% CGST + 1% SGST total amount must be greater than zero.');
  }
  try {
    await updateDoc(doc(db, 'gstTdsReceipts', id), {
      workOrderId: clampString(input.workOrderId, BLUEPRINT_LIMITS.id.maxLength),
      workOrderNo: clampString(input.workOrderNo, BLUEPRINT_LIMITS.GstTdsReceipt.workOrderNo.maxLength),
      invoiceId: clampString(input.invoiceId, BLUEPRINT_LIMITS.id.maxLength),
      invoiceNo: clampString(input.invoiceNo, BLUEPRINT_LIMITS.GstTdsReceipt.invoiceNo.maxLength),
      receivedDate: input.receivedDate,
      cgstTdsAmount,
      sgstTdsAmount,
      amount,
      portalReferenceNo: clampString(
        input.portalReferenceNo,
        BLUEPRINT_LIMITS.GstTdsReceipt.portalReferenceNo.maxLength,
      ),
      remarks: clampString(input.remarks, BLUEPRINT_LIMITS.GstTdsReceipt.remarks.maxLength),
      ...(input.operatorIds !== undefined || input.operatorNames !== undefined
        ? buildOperatorFields(input)
        : {}),
      updatedAt: serverTimestamp(),
    });
    notifyFirebaseRefresh('gstTdsReceipts');
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteGstTdsReceipt(id: string): Promise<void> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return deleteGstTdsReceiptMaria(id);
  }
  const path = `gstTdsReceipts/${id}`;
  try {
    await deleteDoc(doc(db, 'gstTdsReceipts', id));
    notifyFirebaseRefresh('gstTdsReceipts');
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// -----------------------------------------------------------------------------
// Income Tax Record Operations
// -----------------------------------------------------------------------------
export async function createIncomeTaxRecord(
  uid: string,
  input: Omit<IncomeTaxRecord, 'id' | 'ownerId'>,
): Promise<string> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return createIncomeTaxRecordMaria(input);
  }
  const id = makeId('itr');
  const path = `incomeTaxRecords/${id}`;
  if (!isValidDateStr(input.recordDate)) {
    throw new Error('Record Date must use YYYY-MM-DD format.');
  }
  const recordType: IncomeTaxRecordType = (
    BLUEPRINT_LIMITS.IncomeTaxRecord.recordTypes as readonly string[]
  ).includes(input.recordType)
    ? input.recordType
    : 'TDS Deducted (Invoice)';
  const challanOrCertNo = clampString(
    input.challanOrCertNo,
    BLUEPRINT_LIMITS.IncomeTaxRecord.challanOrCertNo.maxLength,
  );
  if (!challanOrCertNo) {
    throw new Error('Challan / Certificate Reference No is required.');
  }
  const amount = Math.max(0.01, toNonNegNumber(input.amount));
  const taxableValue = toNonNegNumber(input.taxableValue);
  const rawBankId =
    recordType === 'TDS Deducted (Invoice)' ? '' : String(input.bankAccountId ?? '');
  const bankAccountId = clampString(rawBankId, BLUEPRINT_LIMITS.id.maxLength);
  const bankAccountName = bankAccountId
    ? clampString(String(input.bankAccountName ?? ''), 160)
    : '';
  try {
    await setDoc(doc(db, 'incomeTaxRecords', id), {
      ownerId: uid,
      workOrderId: clampString(input.workOrderId, BLUEPRINT_LIMITS.id.maxLength),
      workOrderNo: clampString(input.workOrderNo, BLUEPRINT_LIMITS.IncomeTaxRecord.workOrderNo.maxLength),
      recordDate: input.recordDate,
      recordType,
      financialYear: clampString(
        input.financialYear,
        BLUEPRINT_LIMITS.IncomeTaxRecord.financialYear.maxLength,
      ),
      challanOrCertNo,
      panOrTan: clampString(
        input.panOrTan.toUpperCase(),
        BLUEPRINT_LIMITS.IncomeTaxRecord.panOrTan.maxLength,
      ),
      taxableValue,
      amount,
      paymentMode: input.paymentMode,
      bankAccountId,
      bankAccountName,
      remarks: clampString(input.remarks, BLUEPRINT_LIMITS.IncomeTaxRecord.remarks.maxLength),
      ...buildOperatorFields(input),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    notifyFirebaseRefresh('incomeTaxRecords');
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateIncomeTaxRecord(
  id: string,
  input: Omit<IncomeTaxRecord, 'id' | 'ownerId'>,
): Promise<void> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return updateIncomeTaxRecordMaria(id, input);
  }
  const path = `incomeTaxRecords/${id}`;
  if (!isValidDateStr(input.recordDate)) {
    throw new Error('Record Date must use YYYY-MM-DD format.');
  }
  const recordType: IncomeTaxRecordType = (
    BLUEPRINT_LIMITS.IncomeTaxRecord.recordTypes as readonly string[]
  ).includes(input.recordType)
    ? input.recordType
    : 'TDS Deducted (Invoice)';
  const challanOrCertNo = clampString(
    input.challanOrCertNo,
    BLUEPRINT_LIMITS.IncomeTaxRecord.challanOrCertNo.maxLength,
  );
  if (!challanOrCertNo) {
    throw new Error('Challan / Certificate Reference No is required.');
  }
  const amount = Math.max(0.01, toNonNegNumber(input.amount));
  const taxableValue = toNonNegNumber(input.taxableValue);
  const rawBankId =
    recordType === 'TDS Deducted (Invoice)' ? '' : String(input.bankAccountId ?? '');
  const bankAccountId = clampString(rawBankId, BLUEPRINT_LIMITS.id.maxLength);
  const bankAccountName = bankAccountId
    ? clampString(String(input.bankAccountName ?? ''), 160)
    : '';
  try {
    await updateDoc(doc(db, 'incomeTaxRecords', id), {
      workOrderId: clampString(input.workOrderId, BLUEPRINT_LIMITS.id.maxLength),
      workOrderNo: clampString(input.workOrderNo, BLUEPRINT_LIMITS.IncomeTaxRecord.workOrderNo.maxLength),
      recordDate: input.recordDate,
      recordType,
      financialYear: clampString(
        input.financialYear,
        BLUEPRINT_LIMITS.IncomeTaxRecord.financialYear.maxLength,
      ),
      challanOrCertNo,
      panOrTan: clampString(
        input.panOrTan.toUpperCase(),
        BLUEPRINT_LIMITS.IncomeTaxRecord.panOrTan.maxLength,
      ),
      taxableValue,
      amount,
      paymentMode: input.paymentMode,
      bankAccountId,
      bankAccountName,
      remarks: clampString(input.remarks, BLUEPRINT_LIMITS.IncomeTaxRecord.remarks.maxLength),
      ...(input.operatorIds !== undefined || input.operatorNames !== undefined
        ? buildOperatorFields(input)
        : {}),
      updatedAt: serverTimestamp(),
    });
    notifyFirebaseRefresh('incomeTaxRecords');
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteIncomeTaxRecord(id: string): Promise<void> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return deleteIncomeTaxRecordMaria(id);
  }
  const path = `incomeTaxRecords/${id}`;
  try {
    await deleteDoc(doc(db, 'incomeTaxRecords', id));
    notifyFirebaseRefresh('incomeTaxRecords');
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// -----------------------------------------------------------------------------
// Labour Cess Record Operations
// -----------------------------------------------------------------------------
export async function createLabourCessRecord(
  uid: string,
  input: Omit<LabourCessRecord, 'id' | 'ownerId'>,
): Promise<string> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return createLabourCessRecordMaria(input);
  }
  const id = makeId('lcr');
  const path = `labourCessRecords/${id}`;
  if (!isValidDateStr(input.recordDate)) {
    throw new Error('Record Date must use YYYY-MM-DD format.');
  }
  const recordType: LabourCessRecordType = (
    BLUEPRINT_LIMITS.LabourCessRecord.recordTypes as readonly string[]
  ).includes(input.recordType)
    ? input.recordType
    : 'Cess Deducted (Invoice)';
  const challanOrRefNo = clampString(
    input.challanOrRefNo,
    BLUEPRINT_LIMITS.LabourCessRecord.challanOrRefNo.maxLength,
  );
  if (!challanOrRefNo) {
    throw new Error('Challan / Reference No is required.');
  }
  const amount = Math.max(0.01, toNonNegNumber(input.amount));
  const grossBillValue = toNonNegNumber(input.grossBillValue);
  const rawBankId =
    recordType === 'Cess Deducted (Invoice)' ? '' : String(input.bankAccountId ?? '');
  const bankAccountId = clampString(rawBankId, BLUEPRINT_LIMITS.id.maxLength);
  const bankAccountName = bankAccountId
    ? clampString(String(input.bankAccountName ?? ''), 160)
    : '';
  try {
    await setDoc(doc(db, 'labourCessRecords', id), {
      ownerId: uid,
      workOrderId: clampString(input.workOrderId, BLUEPRINT_LIMITS.id.maxLength),
      workOrderNo: clampString(input.workOrderNo, BLUEPRINT_LIMITS.LabourCessRecord.workOrderNo.maxLength),
      recordDate: input.recordDate,
      recordType,
      financialYear: clampString(
        input.financialYear,
        BLUEPRINT_LIMITS.LabourCessRecord.financialYear.maxLength,
      ),
      challanOrRefNo,
      departmentName: clampString(
        input.departmentName,
        BLUEPRINT_LIMITS.LabourCessRecord.departmentName.maxLength,
      ),
      grossBillValue,
      amount,
      paymentMode: input.paymentMode,
      bankAccountId,
      bankAccountName,
      remarks: clampString(input.remarks, BLUEPRINT_LIMITS.LabourCessRecord.remarks.maxLength),
      ...buildOperatorFields(input),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    notifyFirebaseRefresh('labourCessRecords');
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateLabourCessRecord(
  id: string,
  input: Omit<LabourCessRecord, 'id' | 'ownerId'>,
): Promise<void> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return updateLabourCessRecordMaria(id, input);
  }
  const path = `labourCessRecords/${id}`;
  if (!isValidDateStr(input.recordDate)) {
    throw new Error('Record Date must use YYYY-MM-DD format.');
  }
  const recordType: LabourCessRecordType = (
    BLUEPRINT_LIMITS.LabourCessRecord.recordTypes as readonly string[]
  ).includes(input.recordType)
    ? input.recordType
    : 'Cess Deducted (Invoice)';
  const challanOrRefNo = clampString(
    input.challanOrRefNo,
    BLUEPRINT_LIMITS.LabourCessRecord.challanOrRefNo.maxLength,
  );
  if (!challanOrRefNo) {
    throw new Error('Challan / Reference No is required.');
  }
  const amount = Math.max(0.01, toNonNegNumber(input.amount));
  const grossBillValue = toNonNegNumber(input.grossBillValue);
  const rawBankId =
    recordType === 'Cess Deducted (Invoice)' ? '' : String(input.bankAccountId ?? '');
  const bankAccountId = clampString(rawBankId, BLUEPRINT_LIMITS.id.maxLength);
  const bankAccountName = bankAccountId
    ? clampString(String(input.bankAccountName ?? ''), 160)
    : '';
  try {
    await updateDoc(doc(db, 'labourCessRecords', id), {
      workOrderId: clampString(input.workOrderId, BLUEPRINT_LIMITS.id.maxLength),
      workOrderNo: clampString(input.workOrderNo, BLUEPRINT_LIMITS.LabourCessRecord.workOrderNo.maxLength),
      recordDate: input.recordDate,
      recordType,
      financialYear: clampString(
        input.financialYear,
        BLUEPRINT_LIMITS.LabourCessRecord.financialYear.maxLength,
      ),
      challanOrRefNo,
      departmentName: clampString(
        input.departmentName,
        BLUEPRINT_LIMITS.LabourCessRecord.departmentName.maxLength,
      ),
      grossBillValue,
      amount,
      paymentMode: input.paymentMode,
      bankAccountId,
      bankAccountName,
      remarks: clampString(input.remarks, BLUEPRINT_LIMITS.LabourCessRecord.remarks.maxLength),
      ...(input.operatorIds !== undefined || input.operatorNames !== undefined
        ? buildOperatorFields(input)
        : {}),
      updatedAt: serverTimestamp(),
    });
    notifyFirebaseRefresh('labourCessRecords');
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteLabourCessRecord(id: string): Promise<void> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return deleteLabourCessRecordMaria(id);
  }
  const path = `labourCessRecords/${id}`;
  try {
    await deleteDoc(doc(db, 'labourCessRecords', id));
    notifyFirebaseRefresh('labourCessRecords');
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// -----------------------------------------------------------------------------
// Loan Operations
// -----------------------------------------------------------------------------
function coerceLoanPaymentMode(val: unknown): PaymentMode {
  return BLUEPRINT_LIMITS.Loan.paymentModes.includes(val as PaymentMode)
    ? (val as PaymentMode)
    : 'Bank Transfer';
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
    throw new Error(
      `At most ${BLUEPRINT_LIMITS.Loan.maxRepayments} repayment entries are allowed per loan.`,
    );
  }
  const repayments: LoanRepaymentEntry[] = [];
  for (const entry of rawEntries) {
    const amount = toNonNegNumber(entry.amount);
    if (amount <= 0) {
      throw new Error('Each Amount Paid Back must be greater than zero.');
    }
    if (!isValidDateStr(entry.paidDate)) {
      throw new Error('Each Date Loan Amount Paid must be a valid YYYY-MM-DD date.');
    }
    const bankAccountId = clampString(
      String(entry.bankAccountId ?? ''),
      BLUEPRINT_LIMITS.id.maxLength,
    );
    const bankAccountName = bankAccountId
      ? clampString(String(entry.bankAccountName ?? ''), 160)
      : '';
    repayments.push({
      amount,
      paidDate: entry.paidDate,
      paymentMode: coerceLoanPaymentMode(entry.paymentMode),
      ...(bankAccountId ? { bankAccountId } : {}),
      ...(bankAccountName ? { bankAccountName } : {}),
    });
  }
  const paidSum = Math.round(repayments.reduce((s, r) => s + r.amount, 0) * 100) / 100;
  if (paidSum > loanAmount + 0.001) {
    throw new Error('Total Amount Paid Back cannot exceed the total Loan Amount.');
  }
  const paidAmount = Math.min(loanAmount, paidSum);
  const paidDate = repayments.length > 0 ? repayments[repayments.length - 1].paidDate : '';
  const paymentMode =
    repayments.length > 0 ? repayments[repayments.length - 1].paymentMode : 'Bank Transfer';
  const status: LoanStatus =
    paidAmount <= 0 ? 'Pending' : paidAmount >= loanAmount ? 'Paid' : 'Partially Paid';
  return { repayments, paidAmount, paidDate, paymentMode, status };
}

export async function createLoan(
  uid: string,
  input: Omit<Loan, 'id' | 'ownerId'>,
): Promise<string> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return createLoanMaria(input);
  }
  const id = makeId('ln');
  const path = `loans/${id}`;
  if (!isValidDateStr(input.loanDate)) {
    throw new Error('Loan Date must use YYYY-MM-DD format.');
  }
  const loanAmount = Math.max(0.01, toNonNegNumber(input.loanAmount));
  const { repayments, paidAmount, paidDate, paymentMode, status } = sanitizeLoanRepayments(
    input.repayments ?? [],
    loanAmount,
  );
  if (!isValidOptionalDateStr(paidDate)) {
    throw new Error('Paid Date must use YYYY-MM-DD format.');
  }
  const bankAccountId = clampString(String(input.bankAccountId ?? ''), BLUEPRINT_LIMITS.id.maxLength);
  const bankAccountName = bankAccountId ? clampString(String(input.bankAccountName ?? ''), 160) : '';
  const finalPaymentMode = coerceLoanPaymentMode(input.paymentMode);
  try {
    await setDoc(doc(db, 'loans', id), {
      ownerId: uid,
      borrowerName: clampString(input.borrowerName, BLUEPRINT_LIMITS.Loan.borrowerName.maxLength),
      loanAmount,
      loanDate: input.loanDate,
      customFieldLabel: clampString(input.customFieldLabel, BLUEPRINT_LIMITS.Loan.customFieldLabel.maxLength),
      customFieldValue: clampString(input.customFieldValue, BLUEPRINT_LIMITS.Loan.customFieldValue.maxLength),
      paidAmount,
      paidDate,
      paymentMode: finalPaymentMode,
      bankAccountId,
      bankAccountName,
      repayments,
      paymentDetails: clampString(input.paymentDetails, BLUEPRINT_LIMITS.Loan.paymentDetails.maxLength),
      status,
      ...buildOperatorFields(input),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    notifyFirebaseRefresh('loans');
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateLoan(
  id: string,
  input: Omit<Loan, 'id' | 'ownerId'>,
): Promise<void> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return updateLoanMaria(id, input);
  }
  const path = `loans/${id}`;
  if (!isValidDateStr(input.loanDate)) {
    throw new Error('Loan Date must use YYYY-MM-DD format.');
  }
  const loanAmount = Math.max(0.01, toNonNegNumber(input.loanAmount));
  const { repayments, paidAmount, paidDate, paymentMode, status } = sanitizeLoanRepayments(
    input.repayments ?? [],
    loanAmount,
  );
  if (!isValidOptionalDateStr(paidDate)) {
    throw new Error('Paid Date must use YYYY-MM-DD format.');
  }
  const bankAccountId = clampString(String(input.bankAccountId ?? ''), BLUEPRINT_LIMITS.id.maxLength);
  const bankAccountName = bankAccountId ? clampString(String(input.bankAccountName ?? ''), 160) : '';
  const finalPaymentMode = coerceLoanPaymentMode(input.paymentMode);
  try {
    await updateDoc(doc(db, 'loans', id), {
      borrowerName: clampString(input.borrowerName, BLUEPRINT_LIMITS.Loan.borrowerName.maxLength),
      loanAmount,
      loanDate: input.loanDate,
      customFieldLabel: clampString(input.customFieldLabel, BLUEPRINT_LIMITS.Loan.customFieldLabel.maxLength),
      customFieldValue: clampString(input.customFieldValue, BLUEPRINT_LIMITS.Loan.customFieldValue.maxLength),
      paidAmount,
      paidDate,
      paymentMode: finalPaymentMode,
      bankAccountId,
      bankAccountName,
      repayments,
      paymentDetails: clampString(input.paymentDetails, BLUEPRINT_LIMITS.Loan.paymentDetails.maxLength),
      status,
      ...(input.operatorIds !== undefined || input.operatorNames !== undefined
        ? buildOperatorFields(input)
        : {}),
      updatedAt: serverTimestamp(),
    });
    notifyFirebaseRefresh('loans');
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function recordLoanPayment(
  id: string,
  loanAmount: number,
  input: {
    repayments: LoanRepaymentEntry[];
    paymentDetails: string;
  },
): Promise<void> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return recordLoanPaymentMaria(id, loanAmount, input);
  }
  const path = `loans/${id}`;
  const safeLoanAmount = Math.max(0.01, toNonNegNumber(loanAmount));
  const { repayments, paidAmount, paidDate, paymentMode, status } = sanitizeLoanRepayments(
    input.repayments,
    safeLoanAmount,
  );
  try {
    await updateDoc(doc(db, 'loans', id), {
      paidAmount,
      paidDate,
      paymentMode,
      repayments,
      paymentDetails: clampString(input.paymentDetails, BLUEPRINT_LIMITS.Loan.paymentDetails.maxLength),
      status,
      updatedAt: serverTimestamp(),
    });
    notifyFirebaseRefresh('loans');
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteLoan(id: string): Promise<void> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return deleteLoanMaria(id);
  }
  const path = `loans/${id}`;
  try {
    await deleteDoc(doc(db, 'loans', id));
    notifyFirebaseRefresh('loans');
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// -----------------------------------------------------------------------------
// Loan Expense Operations
// -----------------------------------------------------------------------------
export async function createLoanExpense(
  uid: string,
  input: Omit<LoanExpense, 'id' | 'ownerId'>,
): Promise<string> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return createLoanExpenseMaria(input);
  }
  const id = makeId('lnx');
  const path = `loanExpenses/${id}`;
  if (!isValidDateStr(input.expenseDate)) {
    throw new Error('Expense Date must use YYYY-MM-DD format.');
  }
  const amount = Math.max(0.01, toNonNegNumber(input.amount));
  const expenseType: LoanExpenseType = (
    BLUEPRINT_LIMITS.LoanExpense.expenseTypes as readonly string[]
  ).includes(input.expenseType)
    ? input.expenseType
    : 'Misc Exp';
  const title = clampString(String(input.title ?? ''), BLUEPRINT_LIMITS.LoanExpense.title.maxLength);
  const paidTo = clampString(String(input.paidTo ?? ''), BLUEPRINT_LIMITS.LoanExpense.paidTo.maxLength);
  const projectExpenseId = clampString(
    String(input.projectExpenseId ?? ''),
    BLUEPRINT_LIMITS.LoanExpense.projectExpenseId.maxLength,
  );
  const vendorId = clampString(
    String(input.vendorId ?? ''),
    BLUEPRINT_LIMITS.LoanExpense.vendorId.maxLength,
  );
  const vendorName = vendorId
    ? clampString(String(input.vendorName ?? ''), BLUEPRINT_LIMITS.LoanExpense.vendorName.maxLength)
    : '';
  const status = input.status === 'Unpaid' ? 'Unpaid' : 'Paid';
  const bankAccountId = clampString(String(input.bankAccountId ?? ''), BLUEPRINT_LIMITS.id.maxLength);
  const bankAccountName = bankAccountId
    ? clampString(String(input.bankAccountName ?? ''), 160)
    : '';
  try {
    await setDoc(doc(db, 'loanExpenses', id), {
      ownerId: uid,
      loanId: input.loanId,
      borrowerName: clampString(input.borrowerName, BLUEPRINT_LIMITS.LoanExpense.borrowerName.maxLength),
      workOrderId: input.workOrderId,
      workOrderNo: clampString(input.workOrderNo, BLUEPRINT_LIMITS.LoanExpense.workOrderNo.maxLength),
      clientName: clampString(input.clientName, BLUEPRINT_LIMITS.LoanExpense.clientName.maxLength),
      expenseDate: input.expenseDate,
      expenseType,
      title,
      paidTo,
      projectExpenseId,
      vendorId,
      vendorName,
      status,
      amount,
      paymentMode: coerceLoanPaymentMode(input.paymentMode),
      bankAccountId,
      bankAccountName,
      remarks: clampString(input.remarks, BLUEPRINT_LIMITS.LoanExpense.remarks.maxLength),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    notifyFirebaseRefresh('loanExpenses');
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateLoanExpense(
  id: string,
  input: Omit<LoanExpense, 'id' | 'ownerId'>,
): Promise<void> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return updateLoanExpenseMaria(id, input);
  }
  const path = `loanExpenses/${id}`;
  if (!isValidDateStr(input.expenseDate)) {
    throw new Error('Expense Date must use YYYY-MM-DD format.');
  }
  const amount = Math.max(0.01, toNonNegNumber(input.amount));
  const expenseType: LoanExpenseType = (
    BLUEPRINT_LIMITS.LoanExpense.expenseTypes as readonly string[]
  ).includes(input.expenseType)
    ? input.expenseType
    : 'Misc Exp';
  const title = clampString(String(input.title ?? ''), BLUEPRINT_LIMITS.LoanExpense.title.maxLength);
  const paidTo = clampString(String(input.paidTo ?? ''), BLUEPRINT_LIMITS.LoanExpense.paidTo.maxLength);
  const projectExpenseId = clampString(
    String(input.projectExpenseId ?? ''),
    BLUEPRINT_LIMITS.LoanExpense.projectExpenseId.maxLength,
  );
  const vendorId = clampString(
    String(input.vendorId ?? ''),
    BLUEPRINT_LIMITS.LoanExpense.vendorId.maxLength,
  );
  const vendorName = vendorId
    ? clampString(String(input.vendorName ?? ''), BLUEPRINT_LIMITS.LoanExpense.vendorName.maxLength)
    : '';
  const status = input.status === 'Unpaid' ? 'Unpaid' : 'Paid';
  const bankAccountId = clampString(String(input.bankAccountId ?? ''), BLUEPRINT_LIMITS.id.maxLength);
  const bankAccountName = bankAccountId
    ? clampString(String(input.bankAccountName ?? ''), 160)
    : '';
  try {
    await updateDoc(doc(db, 'loanExpenses', id), {
      loanId: input.loanId,
      borrowerName: clampString(input.borrowerName, BLUEPRINT_LIMITS.LoanExpense.borrowerName.maxLength),
      workOrderId: input.workOrderId,
      workOrderNo: clampString(input.workOrderNo, BLUEPRINT_LIMITS.LoanExpense.workOrderNo.maxLength),
      clientName: clampString(input.clientName, BLUEPRINT_LIMITS.LoanExpense.clientName.maxLength),
      expenseDate: input.expenseDate,
      expenseType,
      title,
      paidTo,
      projectExpenseId,
      vendorId,
      vendorName,
      status,
      amount,
      paymentMode: coerceLoanPaymentMode(input.paymentMode),
      bankAccountId,
      bankAccountName,
      remarks: clampString(input.remarks, BLUEPRINT_LIMITS.LoanExpense.remarks.maxLength),
      updatedAt: serverTimestamp(),
    });
    notifyFirebaseRefresh('loanExpenses');
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteLoanExpense(id: string): Promise<void> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return deleteLoanExpenseMaria(id);
  }
  const path = `loanExpenses/${id}`;
  try {
    await deleteDoc(doc(db, 'loanExpenses', id));
    notifyFirebaseRefresh('loanExpenses');
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// -----------------------------------------------------------------------------
// Bank Account Operations
// -----------------------------------------------------------------------------
function sanitizeBankAccountInput(input: Omit<BankAccount, 'id' | 'ownerId'>) {
  const bankName = clampString(input.bankName, BLUEPRINT_LIMITS.BankAccount.bankName.maxLength);
  const accountHolderName = clampString(
    input.accountHolderName,
    BLUEPRINT_LIMITS.BankAccount.accountHolderName.maxLength,
  );
  const accountNumber = clampString(
    input.accountNumber,
    BLUEPRINT_LIMITS.BankAccount.accountNumber.maxLength,
  );
  const ifscCode = clampString(
    input.ifscCode.toUpperCase(),
    BLUEPRINT_LIMITS.BankAccount.ifscCode.maxLength,
  );
  if (!bankName) throw new Error('Bank Name is required.');
  if (!accountHolderName) throw new Error('Account Holder Name is required.');
  if (!accountNumber) throw new Error('Account Number is required.');
  if (ifscCode.length < BLUEPRINT_LIMITS.BankAccount.ifscCode.minLength) {
    throw new Error('IFSC Code must be at least 4 characters.');
  }
  const accountType: BankAccountType = (
    BLUEPRINT_LIMITS.BankAccount.accountTypes as readonly string[]
  ).includes(input.accountType)
    ? input.accountType
    : 'Current';
  const status: BankAccountStatus = (
    BLUEPRINT_LIMITS.BankAccount.statuses as readonly string[]
  ).includes(input.status)
    ? input.status
    : 'Active';
  return {
    bankName,
    accountHolderName,
    accountNumber,
    ifscCode,
    branchName: clampString(input.branchName, BLUEPRINT_LIMITS.BankAccount.branchName.maxLength),
    accountType,
    openingBalance: toNonNegNumber(input.openingBalance),
    upiId: clampString(input.upiId, BLUEPRINT_LIMITS.BankAccount.upiId.maxLength),
    status,
    remarks: clampString(input.remarks, BLUEPRINT_LIMITS.BankAccount.remarks.maxLength),
  };
}

export async function createBankAccount(
  uid: string,
  input: Omit<BankAccount, 'id' | 'ownerId'>,
): Promise<string> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return createBankAccountMaria(input);
  }
  const id = makeId('bnk');
  const path = `bankAccounts/${id}`;
  const fields = sanitizeBankAccountInput(input);
  try {
    await setDoc(doc(db, 'bankAccounts', id), {
      ownerId: uid,
      ...fields,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    notifyFirebaseRefresh('bankAccounts');
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateBankAccount(
  id: string,
  input: Omit<BankAccount, 'id' | 'ownerId'>,
): Promise<void> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return updateBankAccountMaria(id, input);
  }
  const path = `bankAccounts/${id}`;
  const fields = sanitizeBankAccountInput(input);
  try {
    await updateDoc(doc(db, 'bankAccounts', id), {
      ...fields,
      updatedAt: serverTimestamp(),
    });
    emitFirebaseBankPatch(id, fields);
    notifyFirebaseRefresh('bankAccounts');
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteBankAccount(id: string): Promise<void> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return deleteBankAccountMaria(id);
  }
  const path = `bankAccounts/${id}`;
  try {
    await deleteDoc(doc(db, 'bankAccounts', id));
    notifyFirebaseRefresh('bankAccounts');
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function createBankTransaction(
  uid: string,
  input: Omit<BankTransaction, 'id' | 'ownerId'>,
): Promise<string> {
  assertAdminAccess();
  const bankAccountId = clampString(input.bankAccountId, BLUEPRINT_LIMITS.id.maxLength);
  const bankAccountName = clampString(
    input.bankAccountName || 'Bank Account',
    BLUEPRINT_LIMITS.BankTransaction.bankAccountName.maxLength,
  );
  const txDate = isValidDateStr(input.txDate) ? input.txDate : todayIsoDate();
  const txType: BankTxType = input.txType === 'Debit' ? 'Debit' : 'Credit';
  const amount = Math.max(0.01, toNonNegNumber(input.amount));
  const paymentMode: PaymentMode = (
    BLUEPRINT_LIMITS.BankTransaction.paymentModes as readonly string[]
  ).includes(input.paymentMode)
    ? input.paymentMode
    : 'Bank Transfer';
  const referenceNo = clampString(
    input.referenceNo || '',
    BLUEPRINT_LIMITS.BankTransaction.referenceNo.maxLength,
  );
  const description = clampString(
    input.description || '',
    BLUEPRINT_LIMITS.BankTransaction.description.maxLength,
  );
  const balanceAfter = toNonNegNumber(input.balanceAfter);
  const operatorIds = normalizeBankTxOperatorIds(input.operatorIds);
  const operatorNames =
    operatorIds.length > 0 ? normalizeBankTxOperatorNames(input.operatorNames) : [];

  const sanitized: Omit<BankTransaction, 'id' | 'ownerId'> = {
    bankAccountId,
    bankAccountName,
    txDate,
    txType,
    amount,
    paymentMode,
    referenceNo,
    description,
    balanceAfter,
    ...(operatorIds.length > 0 ? { operatorIds, operatorNames } : {}),
  };

  if (IS_MARIADB_MODE) {
    return createBankTransactionMaria(sanitized);
  }

  const id = makeId('btx');
  const path = `bankTransactions/${id}`;
  try {
    await setDoc(doc(db, 'bankTransactions', id), {
      ownerId: uid,
      ...sanitized,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    notifyFirebaseRefresh('bankTransactions');
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteBankTransaction(id: string): Promise<void> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return deleteBankTransactionMaria(id);
  }
  const path = `bankTransactions/${id}`;
  try {
    await deleteDoc(doc(db, 'bankTransactions', id));
    notifyFirebaseRefresh('bankTransactions');
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// -----------------------------------------------------------------------------
// Firm Official Document Operations (with Cloud Chunk Sync + IndexedDB Cache)
// -----------------------------------------------------------------------------
async function deleteChunkDocs(
  docId: string,
  uid: string,
  chunkIds?: string[],
  parentCollection: 'firmDocuments' | 'earnestMoney' | 'workOrders' = 'firmDocuments',
): Promise<void> {
  let idsToDelete = chunkIds;
  if (!idsToDelete) {
    const q = query(
      collection(db, parentCollection, docId, 'fileChunks'),
      where('ownerId', '==', uid),
      limit(BLUEPRINT_LIMITS.FirmDocument.maxChunks),
    );
    const snap = await getDocs(q);
    idsToDelete = snap.docs.map((d) => d.id);
  }
  const BATCH_DELETE_LIMIT = 40;
  for (let i = 0; i < idsToDelete.length; i += BATCH_DELETE_LIMIT) {
    const batch = writeBatch(db);
    for (const chunkId of idsToDelete.slice(i, i + BATCH_DELETE_LIMIT)) {
      batch.delete(doc(db, parentCollection, docId, 'fileChunks', chunkId));
    }
    await batch.commit();
  }
}

async function uploadDocumentChunks(
  uid: string,
  docId: string,
  blob: Blob,
  parentCollection: 'firmDocuments' | 'earnestMoney' | 'workOrders' = 'firmDocuments',
): Promise<{ chunkCount: number; newChunkIds: string[]; previousChunkIds: string[] }> {
  if (blob.size > BLUEPRINT_LIMITS.FirmDocument.maxFileBytes) {
    throw new Error('File size must be 25 MB or less.');
  }
  const base64Chunks = await blobToBase64Chunks(blob, BLUEPRINT_LIMITS.FirmDocument.chunkRawBytes);
  if (base64Chunks.length > BLUEPRINT_LIMITS.FirmDocument.maxChunks) {
    throw new Error('File exceeds maximum allowed cloud chunks.');
  }

  // Record existing chunk IDs first so we can remove them only after new chunks succeed
  const existingSnap = await getDocs(
    query(
      collection(db, parentCollection, docId, 'fileChunks'),
      where('ownerId', '==', uid),
      limit(BLUEPRINT_LIMITS.FirmDocument.maxChunks),
    ),
  );
  const previousChunkIds = existingSnap.docs.map((d) => d.id);

  const uploadNonce = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const newChunkIds: string[] = [];
  const CHUNKS_PER_BATCH = 8; // Keeps each batch well below Firestore's 10 MiB RPC limit

  try {
    for (let i = 0; i < base64Chunks.length; i += CHUNKS_PER_BATCH) {
      const batch = writeBatch(db);
      const slice = base64Chunks.slice(i, i + CHUNKS_PER_BATCH);
      slice.forEach((chunkData, offset) => {
        const chunkIndex = i + offset;
        const chunkId = `c_${uploadNonce}_${String(chunkIndex).padStart(3, '0')}`;
        newChunkIds.push(chunkId);
        batch.set(doc(db, parentCollection, docId, 'fileChunks', chunkId), {
          ownerId: uid,
          docId,
          chunkIndex,
          data: chunkData,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      });
      await batch.commit();
    }
    return { chunkCount: base64Chunks.length, newChunkIds, previousChunkIds };
  } catch (err) {
    // Clean up partially written new chunks on failure
    if (newChunkIds.length > 0) {
      try {
        await deleteChunkDocs(docId, uid, newChunkIds, parentCollection);
      } catch {
        // Ignore cleanup failure
      }
    }
    throw err;
  }
}

export async function downloadDocumentFromCloud(
  uid: string,
  docItem: Pick<FirmDocument, 'id' | 'fileName' | 'fileType'>,
  parentCollection: 'firmDocuments' | 'earnestMoney' | 'workOrders' = 'firmDocuments',
): Promise<{ fileName: string; fileType: string; blob: Blob } | null> {
  if (IS_MARIADB_MODE) {
    if (parentCollection === 'earnestMoney') {
      return downloadEarnestMoneyFileFromMaria(docItem);
    }
    if (parentCollection === 'workOrders') {
      return downloadWorkOrderFileFromMaria(docItem);
    }
    return downloadDocumentFromMaria(docItem);
  }
  const path = `${parentCollection}/${docItem.id}/fileChunks`;
  try {
    const q = query(
      collection(db, parentCollection, docItem.id, 'fileChunks'),
      where('ownerId', '==', uid),
      limit(BLUEPRINT_LIMITS.FirmDocument.maxChunks),
    );
    const snap = await getDocs(q);
    if (snap.empty) {
      return null;
    }
    const sorted = snap.docs
      .map((d) => {
        const data = d.data() as Record<string, unknown>;
        return {
          chunkIndex: Number(data.chunkIndex ?? 0),
          data: String(data.data ?? ''),
        };
      })
      .filter((c) => c.data.length > 0)
      .sort((a, b) => a.chunkIndex - b.chunkIndex);

    if (sorted.length === 0) {
      return null;
    }

    const blob = base64ChunksToBlob(
      sorted.map((c) => c.data),
      docItem.fileType || 'application/octet-stream',
    );
    await saveDocumentBlob(
      docItem.id,
      blob,
      docItem.fileName,
      docItem.fileType || 'application/octet-stream',
    );
    return {
      fileName: docItem.fileName,
      fileType: docItem.fileType || 'application/octet-stream',
      blob,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function syncLocalDocumentToCloud(
  uid: string,
  docId: string,
  blob: Blob,
): Promise<number> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return syncLocalDocumentToMaria(docId, blob);
  }
  const path = `firmDocuments/${docId}`;
  try {
    const { chunkCount, previousChunkIds } = await uploadDocumentChunks(uid, docId, blob);
    await updateDoc(doc(db, 'firmDocuments', docId), {
      hasCloudFile: true,
      chunkCount,
      updatedAt: serverTimestamp(),
    });
    if (previousChunkIds.length > 0) {
      await deleteChunkDocs(docId, uid, previousChunkIds);
    }
    notifyFirebaseRefresh('firmDocuments');
    return chunkCount;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function createFirmDocument(
  uid: string,
  input: Omit<FirmDocument, 'id' | 'ownerId' | 'hasCloudFile' | 'chunkCount'>,
  file?: File | null,
): Promise<string> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return createFirmDocumentMaria(input, file);
  }
  const normalizedType = clampString(
    input.documentType,
    BLUEPRINT_LIMITS.FirmDocument.documentType.maxLength,
  );
  const effectiveExpiryDate = (
    BLUEPRINT_LIMITS.FirmDocument.noExpiryTypes as readonly string[]
  ).includes(normalizedType)
    ? ''
    : input.expiryDate;
  if (!isValidOptionalDateStr(input.issueDate) || !isValidOptionalDateStr(effectiveExpiryDate)) {
    throw new Error('Issue Date and Expiry Date must use YYYY-MM-DD format.');
  }
  const id = makeId('doc');
  const path = `firmDocuments/${id}`;
  if (file) {
    await saveDocumentFile(id, file);
  }

  let createdParent = false;
  try {
    await setDoc(doc(db, 'firmDocuments', id), {
      ownerId: uid,
      documentType: normalizedType,
      documentTitle: clampString(input.documentTitle, BLUEPRINT_LIMITS.FirmDocument.documentTitle.maxLength),
      documentNumber: clampString(input.documentNumber, BLUEPRINT_LIMITS.FirmDocument.documentNumber.maxLength),
      issuingAuthority: clampString(
        input.issuingAuthority,
        BLUEPRINT_LIMITS.FirmDocument.issuingAuthority.maxLength,
      ),
      issueDate: input.issueDate,
      expiryDate: effectiveExpiryDate,
      fileName: clampString(
        file ? file.name : input.fileName,
        BLUEPRINT_LIMITS.FirmDocument.fileName.maxLength,
      ),
      fileType: clampString(
        file ? file.type || 'application/octet-stream' : input.fileType,
        BLUEPRINT_LIMITS.FirmDocument.fileType.maxLength,
      ),
      fileSize: toNonNegNumber(file ? file.size : input.fileSize),
      hasLocalFile: Boolean(file || input.hasLocalFile),
      hasCloudFile: false,
      chunkCount: 0,
      remarks: clampString(input.remarks, BLUEPRINT_LIMITS.FirmDocument.remarks.maxLength),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    createdParent = true;

    if (file) {
      const { chunkCount } = await uploadDocumentChunks(uid, id, file);
      await updateDoc(doc(db, 'firmDocuments', id), {
        hasCloudFile: true,
        chunkCount,
        updatedAt: serverTimestamp(),
      });
    }
    notifyFirebaseRefresh('firmDocuments');
    return id;
  } catch (error) {
    if (createdParent) {
      try {
        await deleteDoc(doc(db, 'firmDocuments', id));
      } catch {
        // Ignore rollback failure
      }
    }
    if (file) {
      await deleteDocumentFile(id);
    }
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateFirmDocument(
  uid: string,
  id: string,
  input: Omit<FirmDocument, 'id' | 'ownerId'>,
  file?: File | null,
): Promise<void> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return updateFirmDocumentMaria(id, input, file);
  }
  const normalizedType = clampString(
    input.documentType,
    BLUEPRINT_LIMITS.FirmDocument.documentType.maxLength,
  );
  const effectiveExpiryDate = (
    BLUEPRINT_LIMITS.FirmDocument.noExpiryTypes as readonly string[]
  ).includes(normalizedType)
    ? ''
    : input.expiryDate;
  if (!isValidOptionalDateStr(input.issueDate) || !isValidOptionalDateStr(effectiveExpiryDate)) {
    throw new Error('Issue Date and Expiry Date must use YYYY-MM-DD format.');
  }
  const path = `firmDocuments/${id}`;

  try {
    let hasCloudFile = Boolean(input.hasCloudFile);
    let chunkCount = Number(input.chunkCount ?? 0);
    let previousChunkIds: string[] = [];

    if (file) {
      await saveDocumentFile(id, file);
      const uploaded = await uploadDocumentChunks(uid, id, file);
      hasCloudFile = true;
      chunkCount = uploaded.chunkCount;
      previousChunkIds = uploaded.previousChunkIds;
    } else if (!hasCloudFile) {
      // If editing a pre-cloud-sync doc on the original browser, migrate its local file to cloud now
      const localRec = await getDocumentFile(id);
      if (localRec) {
        const uploaded = await uploadDocumentChunks(uid, id, localRec.blob);
        hasCloudFile = true;
        chunkCount = uploaded.chunkCount;
        previousChunkIds = uploaded.previousChunkIds;
      }
    }

    await updateDoc(doc(db, 'firmDocuments', id), {
      documentType: normalizedType,
      documentTitle: clampString(input.documentTitle, BLUEPRINT_LIMITS.FirmDocument.documentTitle.maxLength),
      documentNumber: clampString(input.documentNumber, BLUEPRINT_LIMITS.FirmDocument.documentNumber.maxLength),
      issuingAuthority: clampString(
        input.issuingAuthority,
        BLUEPRINT_LIMITS.FirmDocument.issuingAuthority.maxLength,
      ),
      issueDate: input.issueDate,
      expiryDate: effectiveExpiryDate,
      fileName: clampString(
        file ? file.name : input.fileName,
        BLUEPRINT_LIMITS.FirmDocument.fileName.maxLength,
      ),
      fileType: clampString(
        file ? file.type || 'application/octet-stream' : input.fileType,
        BLUEPRINT_LIMITS.FirmDocument.fileType.maxLength,
      ),
      fileSize: toNonNegNumber(file ? file.size : input.fileSize),
      hasLocalFile: Boolean(file || input.hasLocalFile),
      hasCloudFile,
      chunkCount,
      remarks: clampString(input.remarks, BLUEPRINT_LIMITS.FirmDocument.remarks.maxLength),
      updatedAt: serverTimestamp(),
    });

    if (previousChunkIds.length > 0) {
      await deleteChunkDocs(id, uid, previousChunkIds);
    }
    notifyFirebaseRefresh('firmDocuments');
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteFirmDocument(uid: string, id: string): Promise<void> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return deleteFirmDocumentMaria(id);
  }
  const path = `firmDocuments/${id}`;
  try {
    await deleteChunkDocs(id, uid);
    await deleteDoc(doc(db, 'firmDocuments', id));
    await deleteDocumentFile(id);
    notifyFirebaseRefresh('firmDocuments');
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// -----------------------------------------------------------------------------
// Invoice Operations
// -----------------------------------------------------------------------------
export interface InvoiceInput {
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
  items: {
    description: string;
    sac: string;
    taxableAmount: number | string;
    cgstRate: number | string;
    sgstRate: number | string;
  }[];
  amountInWords?: string;
  bankName: string;
  bankAccountNo: string;
  bankIfsc: string;
  jurisdictionNote: string;
  certificationNote: string;
  status: InvoiceStatus;
  gstHoldStatus?: InvoiceGstHoldStatus;
  gstReleasedDate?: string;
  gstReleasedBankAccountId?: string;
  gstReleasedBankName?: string;
  operatorIds?: string[];
  operatorNames?: string[];
}

function buildSanitizedInvoiceFields(input: InvoiceInput) {
  const invoiceNo = clampString(input.invoiceNo, BLUEPRINT_LIMITS.Invoice.invoiceNo.maxLength);
  if (!invoiceNo) throw new Error('Invoice No is required.');
  if (!isValidDateStr(input.invoiceDate)) throw new Error('Valid Invoice Date is required.');
  const supplierName = clampString(input.supplierName, BLUEPRINT_LIMITS.Invoice.supplierName.maxLength);
  if (!supplierName) throw new Error('Supplier Name is required.');
  const billedToName = clampString(input.billedToName, BLUEPRINT_LIMITS.Invoice.billedToName.maxLength);
  if (!billedToName) throw new Error('Billed To Name is required.');

  const optionalDates: [string, string][] = [
    ['Buyer\'s Order Date', input.buyersOrderDate],
    ['Receipt Voucher Date', input.receiptVoucherDate],
    ['Date of Completion', input.dateOfCompletion],
    ['P.O Date', input.poDate],
  ];
  for (const [label, val] of optionalDates) {
    if (!isValidOptionalDateStr(val)) {
      throw new Error(`${label} must be a valid YYYY-MM-DD date or left blank.`);
    }
  }

  const sanitizedItems = input.items
    .slice(0, BLUEPRINT_LIMITS.Invoice.maxItems)
    .map((raw) => computeInvoiceLineItem(raw))
    .filter((item) => item.description.length > 0);

  if (sanitizedItems.length === 0) {
    throw new Error('At least one service line item with a description is required.');
  }

  const totals = computeInvoiceTotals(sanitizedItems);
  const autoWords = numberToIndianRupeesWords(totals.roundedOffTotal);
  const amountInWords = clampString(
    input.amountInWords && input.amountInWords.trim().length > 0 ? input.amountInWords : autoWords,
    BLUEPRINT_LIMITS.Invoice.amountInWords.maxLength,
  );

  const workOrderId = clampString(input.workOrderId, BLUEPRINT_LIMITS.id.maxLength);
  const workOrderNo = workOrderId
    ? clampString(input.workOrderNo, BLUEPRINT_LIMITS.Invoice.workOrderNo.maxLength)
    : '';

  const calc = computeApdclBillCalculation({
    totalTaxableAmount: totals.totalTaxableAmount,
    totalCgstAmount: totals.totalCgstAmount,
    totalSgstAmount: totals.totalSgstAmount,
    totalAmount: totals.roundedOffTotal,
  });

  const requestedHoldStatus = String(input.gstHoldStatus ?? '');
  const gstHoldStatus: InvoiceGstHoldStatus =
    input.status === 'Cancelled'
      ? 'None'
      : requestedHoldStatus === 'Held' || requestedHoldStatus === 'Released'
        ? (requestedHoldStatus as InvoiceGstHoldStatus)
        : calc.gstOnHoldAmount > 0
          ? 'Held'
          : 'None';
  const gstHoldAmount =
    input.status === 'Cancelled' || gstHoldStatus === 'None' ? 0 : calc.gstOnHoldAmount;
  const rawReleasedDate = String(input.gstReleasedDate ?? '');
  const gstReleasedDate =
    gstHoldStatus === 'Released' && isValidOptionalDateStr(rawReleasedDate)
      ? rawReleasedDate
      : '';
  const gstReleasedBankAccountId =
    gstHoldStatus === 'Released'
      ? clampString(String(input.gstReleasedBankAccountId ?? ''), BLUEPRINT_LIMITS.id.maxLength)
      : '';
  const gstReleasedBankName =
    gstHoldStatus === 'Released' && gstReleasedBankAccountId
      ? clampString(String(input.gstReleasedBankName ?? ''), 160)
      : '';

  return {
    workOrderId,
    workOrderNo,
    invoiceNo,
    invoiceDate: input.invoiceDate,
    supplierName,
    supplierAddress: clampString(input.supplierAddress, BLUEPRINT_LIMITS.Invoice.supplierAddress.maxLength),
    supplierGstin: clampString(input.supplierGstin.toUpperCase(), BLUEPRINT_LIMITS.Invoice.supplierGstin.maxLength),
    supplierPan: clampString(input.supplierPan.toUpperCase(), BLUEPRINT_LIMITS.Invoice.supplierPan.maxLength),
    supplierState: clampString(input.supplierState, BLUEPRINT_LIMITS.Invoice.supplierState.maxLength),
    supplierStateCode: clampString(input.supplierStateCode, BLUEPRINT_LIMITS.Invoice.supplierStateCode.maxLength),
    supplierContact: clampString(input.supplierContact, BLUEPRINT_LIMITS.Invoice.supplierContact.maxLength),
    billedToName,
    billedToAddress: clampString(input.billedToAddress, BLUEPRINT_LIMITS.Invoice.billedToAddress.maxLength),
    billedToGstin: clampString(input.billedToGstin.toUpperCase(), BLUEPRINT_LIMITS.Invoice.billedToGstin.maxLength),
    billedToPan: clampString(input.billedToPan.toUpperCase(), BLUEPRINT_LIMITS.Invoice.billedToPan.maxLength),
    buyersOrderNo: clampString(input.buyersOrderNo, BLUEPRINT_LIMITS.Invoice.buyersOrderNo.maxLength),
    buyersOrderDate: input.buyersOrderDate,
    mbNo: clampString(input.mbNo, BLUEPRINT_LIMITS.Invoice.mbNo.maxLength),
    pageNo: clampString(input.pageNo, BLUEPRINT_LIMITS.Invoice.pageNo.maxLength),
    receiptVoucherNo: clampString(input.receiptVoucherNo, BLUEPRINT_LIMITS.Invoice.receiptVoucherNo.maxLength),
    receiptVoucherDate: input.receiptVoucherDate,
    dateOfCompletion: input.dateOfCompletion,
    poNo: clampString(input.poNo, BLUEPRINT_LIMITS.Invoice.poNo.maxLength),
    poDate: input.poDate,
    items: sanitizedItems,
    totalTaxableAmount: totals.totalTaxableAmount,
    totalCgstAmount: totals.totalCgstAmount,
    totalSgstAmount: totals.totalSgstAmount,
    totalInvoiceValue: totals.totalInvoiceValue,
    roundedOffTotal: totals.roundedOffTotal,
    amountInWords,
    bankName: clampString(input.bankName, BLUEPRINT_LIMITS.Invoice.bankName.maxLength),
    bankAccountNo: clampString(input.bankAccountNo, BLUEPRINT_LIMITS.Invoice.bankAccountNo.maxLength),
    bankIfsc: clampString(input.bankIfsc.toUpperCase(), BLUEPRINT_LIMITS.Invoice.bankIfsc.maxLength),
    jurisdictionNote: clampString(input.jurisdictionNote, BLUEPRINT_LIMITS.Invoice.jurisdictionNote.maxLength),
    certificationNote: clampString(input.certificationNote, BLUEPRINT_LIMITS.Invoice.certificationNote.maxLength),
    status: input.status,
    gstHoldStatus,
    gstHoldAmount,
    gstReleasedDate,
    gstReleasedBankAccountId,
    gstReleasedBankName,
    ...buildOperatorFields(input),
  };
}

export async function createInvoice(uid: string, input: InvoiceInput): Promise<string> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return createInvoiceMaria(input);
  }
  const id = makeId('inv');
  const path = `invoices/${id}`;
  const fields = buildSanitizedInvoiceFields(input);

  let tokenEmailVerified: unknown;
  if (auth.currentUser) {
    try {
      let tokenResult = await auth.currentUser.getIdTokenResult();
      tokenEmailVerified = tokenResult.claims.email_verified;
      if (auth.currentUser.emailVerified && tokenEmailVerified !== true) {
        await auth.currentUser.getIdToken(true);
        tokenResult = await auth.currentUser.getIdTokenResult();
        tokenEmailVerified = tokenResult.claims.email_verified;
      }
    } catch {
      tokenEmailVerified = 'err';
    }
  }

  try {
    await setDoc(doc(db, 'invoices', id), {
      ownerId: uid,
      ...fields,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    notifyFirebaseRefresh('invoices');
    return id;
  } catch (error) {
    const errorCode =
      error && typeof error === 'object' && 'code' in error
        ? String((error as { code?: unknown }).code)
        : 'unknown';
    let woOwnerMatch = 'na';
    if (fields.workOrderId) {
      try {
        const woSnap = await getDoc(doc(db, 'workOrders', fields.workOrderId));
        woOwnerMatch = woSnap.exists()
          ? String(woSnap.data()?.ownerId === uid)
          : 'missing';
      } catch {
        woOwnerMatch = 'read-err';
      }
    }
    const issues: string[] = [];
    if (!auth.currentUser?.uid) issues.push('no-uid');
    if (tokenEmailVerified !== true) issues.push(`tok-ev(${String(tokenEmailVerified)})`);
    if (!BLUEPRINT_LIMITS.id.pattern.test(id)) issues.push('bad-doc-id');
    if (!BLUEPRINT_LIMITS.id.pattern.test(uid)) issues.push('bad-owner-id');
    const allKeys = ['ownerId', ...Object.keys(fields), 'createdAt', 'updatedAt'];
    const extraKeys = allKeys.filter((k) => !ALLOWED_INVOICE_DOC_KEYS.has(k));
    if (extraKeys.length > 0) issues.push(`extra(${extraKeys.join('|')})`);
    if (fields.workOrderId && !BLUEPRINT_LIMITS.id.pattern.test(fields.workOrderId)) issues.push('bad-wo-id');
    if (fields.workOrderNo.length > 64) issues.push('bad-workOrderNo');
    if (!fields.invoiceNo || fields.invoiceNo.length > 64) issues.push('bad-invoiceNo');
    if (!isValidDateStr(fields.invoiceDate)) issues.push('bad-invoiceDate');
    if (!fields.supplierName || fields.supplierName.length > 160) issues.push('bad-supplierName');
    if (fields.supplierAddress.length > 300) issues.push('bad-supplierAddress');
    if (fields.supplierGstin.length > 32) issues.push('bad-supplierGstin');
    if (fields.supplierPan.length > 20) issues.push('bad-supplierPan');
    if (fields.supplierState.length > 64) issues.push('bad-supplierState');
    if (fields.supplierStateCode.length > 8) issues.push('bad-supplierStateCode');
    if (fields.supplierContact.length > 32) issues.push('bad-supplierContact');
    if (!fields.billedToName || fields.billedToName.length > 200) issues.push('bad-billedToName');
    if (fields.billedToAddress.length > 400) issues.push('bad-billedToAddress');
    if (fields.billedToGstin.length > 32) issues.push('bad-billedToGstin');
    if (fields.billedToPan.length > 20) issues.push('bad-billedToPan');
    if (fields.buyersOrderNo.length > 120) issues.push('bad-buyersOrderNo');
    if (!isValidOptionalDateStr(fields.buyersOrderDate)) issues.push(`bad-buyersOrderDate(${fields.buyersOrderDate})`);
    if (fields.mbNo.length > 64) issues.push('bad-mbNo');
    if (fields.pageNo.length > 64) issues.push('bad-pageNo');
    if (fields.receiptVoucherNo.length > 64) issues.push('bad-receiptVoucherNo');
    if (!isValidOptionalDateStr(fields.receiptVoucherDate)) issues.push(`bad-rvDate(${fields.receiptVoucherDate})`);
    if (!isValidOptionalDateStr(fields.dateOfCompletion)) issues.push(`bad-docDate(${fields.dateOfCompletion})`);
    if (fields.poNo.length > 64) issues.push('bad-poNo');
    if (!isValidOptionalDateStr(fields.poDate)) issues.push(`bad-poDate(${fields.poDate})`);
    if (fields.items.length < 1 || fields.items.length > 25) issues.push(`bad-items-len(${fields.items.length})`);
    const item0 = fields.items[0] as Record<string, unknown> | undefined;
    if (!item0) {
      issues.push('missing-item0');
    } else {
      const desc = item0.description;
      const sac = item0.sac;
      if (typeof desc !== 'string' || !desc || desc.length > 1000) issues.push('bad-item0-desc');
      if (typeof sac !== 'string' || sac.length > 24) issues.push('bad-item0-sac');
      for (const nk of ['taxableAmount', 'cgstRate', 'cgstAmount', 'sgstRate', 'sgstAmount', 'lineTotal']) {
        if (!isFiniteNonNeg(item0[nk])) issues.push(`bad-item0-${nk}`);
      }
    }
    if (!['None', 'Held', 'Released'].includes(fields.gstHoldStatus)) issues.push(`bad-gstHold(${fields.gstHoldStatus})`);
    if (!isFiniteNonNeg(fields.gstHoldAmount)) issues.push(`bad-gstHoldAmt(${String(fields.gstHoldAmount)})`);
    if (!isValidOptionalDateStr(fields.gstReleasedDate)) issues.push(`bad-relDate(${fields.gstReleasedDate})`);
    if (fields.gstReleasedBankAccountId && !BLUEPRINT_LIMITS.id.pattern.test(fields.gstReleasedBankAccountId)) {
      issues.push('bad-relBankId');
    }
    if (fields.gstReleasedBankName.length > 160) issues.push('bad-relBankName');

    const diag = `diag[method=setDoc,code=${errorCode},issues=${issues.length ? issues.join(',') : 'none'},tokEv=${String(tokenEmailVerified)},ownerMatch=${String(auth.currentUser?.uid === uid)},wo=${fields.workOrderId || 'empty'},woOwner=${woOwnerMatch},status=${fields.status},gstHold=${fields.gstHoldStatus},gstAmt=${fields.gstHoldAmount}]`;
    const wrapped =
      error instanceof Error
        ? new Error(`${error.message} (${diag})`)
        : new Error(`${String(error)} (${diag})`);
    handleFirestoreError(wrapped, OperationType.CREATE, path);
    throw wrapped;
  }
}

const ALLOWED_INVOICE_DOC_KEYS = new Set<string>([
  'ownerId',
  'workOrderId',
  'workOrderNo',
  'invoiceNo',
  'invoiceDate',
  'supplierName',
  'supplierAddress',
  'supplierGstin',
  'supplierPan',
  'supplierState',
  'supplierStateCode',
  'supplierContact',
  'billedToName',
  'billedToAddress',
  'billedToGstin',
  'billedToPan',
  'buyersOrderNo',
  'buyersOrderDate',
  'mbNo',
  'pageNo',
  'receiptVoucherNo',
  'receiptVoucherDate',
  'dateOfCompletion',
  'poNo',
  'poDate',
  'items',
  'totalTaxableAmount',
  'totalCgstAmount',
  'totalSgstAmount',
  'totalInvoiceValue',
  'roundedOffTotal',
  'amountInWords',
  'bankName',
  'bankAccountNo',
  'bankIfsc',
  'jurisdictionNote',
  'certificationNote',
  'status',
  'gstHoldStatus',
  'gstHoldAmount',
  'gstReleasedDate',
  'gstReleasedBankAccountId',
  'gstReleasedBankName',
  'operatorIds',
  'operatorNames',
  'createdAt',
  'updatedAt',
]);

async function buildLegacyInvoiceCleanup(id: string): Promise<{
  cleanup: Record<string, unknown>;
  needsCreatedAt: boolean;
  existingStatus?: string;
  existingData: Record<string, unknown>;
}> {
  const snap = await getDoc(doc(db, 'invoices', id));
  const data = snap.exists() ? (snap.data() as Record<string, unknown>) : {};
  const cleanup: Record<string, unknown> = {};
  for (const key of Object.keys(data)) {
    if (!ALLOWED_INVOICE_DOC_KEYS.has(key)) {
      cleanup[key] = deleteField();
    }
  }
  return {
    cleanup,
    needsCreatedAt: snap.exists() && data.createdAt === undefined,
    existingStatus: typeof data.status === 'string' ? data.status : undefined,
    existingData: data,
  };
}

const ALLOWED_INVOICE_ITEM_KEYS = new Set<string>([
  'description',
  'sac',
  'taxableAmount',
  'cgstRate',
  'cgstAmount',
  'sgstRate',
  'sgstAmount',
  'lineTotal',
]);

function isFiniteNonNeg(val: unknown): boolean {
  return typeof val === 'number' && Number.isFinite(val) && val >= 0;
}

function diagnoseInvoicePayloadLocally(
  id: string,
  authUid: string | undefined,
  emailVerified: boolean | undefined,
  tokenEmailVerified: unknown,
  signInProvider: string | null | undefined,
  existingData: Record<string, unknown>,
  fields: ReturnType<typeof buildSanitizedInvoiceFields>,
  woOwnerMatch: string,
  needsCreatedAt: boolean,
  cleanupCount: number,
  errorCode: string,
): string {
  const issues: string[] = [];
  if (!authUid) issues.push('no-uid');
  if (!emailVerified) issues.push('email-unverified');
  if (tokenEmailVerified !== true) issues.push(`tok-ev(${String(tokenEmailVerified)})`);
  if (!BLUEPRINT_LIMITS.id.pattern.test(id)) issues.push('bad-doc-id');
  if (Object.keys(existingData).length === 0) issues.push('missing-existing-doc');
  if (existingData.ownerId !== authUid) {
    issues.push(`owner-mismatch(${String(existingData.ownerId)}!=${String(authUid)})`);
  }
  if (existingData.status === 'Paid' || existingData.status === 'Cancelled') {
    issues.push(`locked-status(${String(existingData.status)})`);
  }
  const extraKeys = Object.keys(existingData).filter((k) => !ALLOWED_INVOICE_DOC_KEYS.has(k));
  const incomingKeySet = new Set<string>([
    ...Object.keys(existingData).filter((k) => ALLOWED_INVOICE_DOC_KEYS.has(k)),
    ...Object.keys(fields),
    ...(needsCreatedAt ? ['createdAt'] : []),
    'updatedAt',
  ]);
  const missingKeys = Array.from(ALLOWED_INVOICE_DOC_KEYS).filter((k) => !incomingKeySet.has(k));
  if (missingKeys.length > 0) issues.push(`missing-keys(${missingKeys.join('|')})`);
  if (fields.workOrderId && !BLUEPRINT_LIMITS.id.pattern.test(fields.workOrderId)) {
    issues.push('bad-wo-id');
  }
  if (fields.workOrderNo.length > 64) issues.push('bad-workOrderNo');
  if (!fields.invoiceNo || fields.invoiceNo.length > 64) issues.push('bad-invoiceNo');
  if (!isValidDateStr(fields.invoiceDate)) issues.push('bad-invoiceDate');
  if (!fields.supplierName || fields.supplierName.length > 160) issues.push('bad-supplierName');
  if (fields.supplierAddress.length > 300) issues.push('bad-supplierAddress');
  if (fields.supplierGstin.length > 32) issues.push('bad-supplierGstin');
  if (fields.supplierPan.length > 20) issues.push('bad-supplierPan');
  if (fields.supplierState.length > 64) issues.push('bad-supplierState');
  if (fields.supplierStateCode.length > 8) issues.push('bad-supplierStateCode');
  if (fields.supplierContact.length > 32) issues.push('bad-supplierContact');
  if (!fields.billedToName || fields.billedToName.length > 200) issues.push('bad-billedToName');
  if (fields.billedToAddress.length > 400) issues.push('bad-billedToAddress');
  if (fields.billedToGstin.length > 32) issues.push('bad-billedToGstin');
  if (fields.billedToPan.length > 20) issues.push('bad-billedToPan');
  if (fields.buyersOrderNo.length > 120) issues.push('bad-buyersOrderNo');
  if (!isValidOptionalDateStr(fields.buyersOrderDate)) issues.push('bad-buyersOrderDate');
  if (fields.mbNo.length > 64) issues.push('bad-mbNo');
  if (fields.pageNo.length > 64) issues.push('bad-pageNo');
  if (fields.receiptVoucherNo.length > 64) issues.push('bad-receiptVoucherNo');
  if (!isValidOptionalDateStr(fields.receiptVoucherDate)) issues.push('bad-receiptVoucherDate');
  if (!isValidOptionalDateStr(fields.dateOfCompletion)) issues.push('bad-dateOfCompletion');
  if (fields.poNo.length > 64) issues.push('bad-poNo');
  if (!isValidOptionalDateStr(fields.poDate)) issues.push('bad-poDate');
  if (fields.items.length < 1 || fields.items.length > 25) {
    issues.push(`bad-items-len(${fields.items.length})`);
  }
  const item0 = fields.items[0] as Record<string, unknown> | undefined;
  if (!item0) {
    issues.push('missing-item0');
  } else {
    const item0Keys = Object.keys(item0);
    const missingItemKeys = Array.from(ALLOWED_INVOICE_ITEM_KEYS).filter((k) => !item0Keys.includes(k));
    const extraItemKeys = item0Keys.filter((k) => !ALLOWED_INVOICE_ITEM_KEYS.has(k));
    if (missingItemKeys.length > 0) issues.push(`item0-missing(${missingItemKeys.join('|')})`);
    if (extraItemKeys.length > 0) issues.push(`item0-extra(${extraItemKeys.join('|')})`);
    const desc = item0.description;
    const sac = item0.sac;
    if (typeof desc !== 'string' || !desc || desc.length > 1000) issues.push('bad-item0-desc');
    if (typeof sac !== 'string' || sac.length > 24) issues.push('bad-item0-sac');
    for (const numKey of ['taxableAmount', 'cgstRate', 'cgstAmount', 'sgstRate', 'sgstAmount', 'lineTotal']) {
      if (!isFiniteNonNeg(item0[numKey])) issues.push(`bad-item0-${numKey}`);
    }
    if (
      (typeof item0.cgstRate === 'number' && item0.cgstRate > 100) ||
      (typeof item0.sgstRate === 'number' && item0.sgstRate > 100)
    ) {
      issues.push('bad-item0-tax');
    }
  }
  for (const tKey of [
    'totalTaxableAmount',
    'totalCgstAmount',
    'totalSgstAmount',
    'totalInvoiceValue',
    'roundedOffTotal',
  ] as const) {
    if (!isFiniteNonNeg(fields[tKey])) issues.push(`bad-${tKey}`);
  }
  if (fields.amountInWords.length > 300) issues.push('bad-amountInWords');
  if (fields.bankName.length > 120) issues.push('bad-bankName');
  if (fields.bankAccountNo.length > 48) issues.push('bad-bankAccountNo');
  if (fields.bankIfsc.length > 20) issues.push('bad-bankIfsc');
  if (fields.jurisdictionNote.length > 200) issues.push('bad-jurisdictionNote');
  if (fields.certificationNote.length > 240) issues.push('bad-certificationNote');
  if (!BLUEPRINT_LIMITS.Invoice.statuses.includes(fields.status)) issues.push('bad-status');

  const rawCreatedAt = existingData.createdAt as { seconds?: unknown; nanoseconds?: unknown } | null | undefined;
  const isTsInstance = rawCreatedAt instanceof Timestamp;
  const createdAtType =
    rawCreatedAt === undefined
      ? 'missing'
      : rawCreatedAt === null
        ? 'null'
        : isTsInstance
          ? 'Timestamp'
          : typeof rawCreatedAt === 'object' &&
              typeof rawCreatedAt.seconds === 'number' &&
              typeof rawCreatedAt.nanoseconds === 'number'
            ? 'ts-like'
            : typeof rawCreatedAt;
  const woMatch = String(existingData.workOrderId ?? '') === fields.workOrderId;
  return `diag[method=updateDoc,code=${errorCode},tokEv=${String(tokenEmailVerified)},prov=${String(signInProvider ?? 'none')},issues=${issues.length ? issues.join(',') : 'none'},exKeys=${Object.keys(existingData).length},extraKeys=${extraKeys.length},inKeys=${incomingKeySet.size},items=${fields.items.length},cleanup=${cleanupCount},needsCreatedAt=${needsCreatedAt},createdAt=${createdAtType},status=${String(existingData.status ?? 'missing')}->${fields.status},wo=${fields.workOrderId ? 'set' : 'empty'},woMatch=${woMatch},woOwner=${woOwnerMatch}]`;
}

function valuesEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
    return false;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((item, idx) => valuesEqual(item, b[idx]));
  }
  const recA = a as Record<string, unknown>;
  const recB = b as Record<string, unknown>;
  const keysA = Object.keys(recA);
  const keysB = Object.keys(recB);
  if (keysA.length !== keysB.length) return false;
  return keysA.every((k) => Object.prototype.hasOwnProperty.call(recB, k) && valuesEqual(recA[k], recB[k]));
}

export async function updateInvoice(id: string, input: InvoiceInput): Promise<void> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return updateInvoiceMaria(id, input);
  }
  const path = `invoices/${id}`;
  const fields = buildSanitizedInvoiceFields(input);

  // Ensure JWT email_verified claim is current if user profile already shows verified
  let tokenEmailVerified: unknown;
  let signInProvider: string | null | undefined;
  if (auth.currentUser) {
    try {
      let tokenResult = await auth.currentUser.getIdTokenResult();
      tokenEmailVerified = tokenResult.claims.email_verified;
      signInProvider = tokenResult.signInProvider;
      if (auth.currentUser.emailVerified && tokenEmailVerified !== true) {
        await auth.currentUser.getIdToken(true);
        tokenResult = await auth.currentUser.getIdTokenResult();
        tokenEmailVerified = tokenResult.claims.email_verified;
        signInProvider = tokenResult.signInProvider;
      }
    } catch {
      tokenEmailVerified = 'err';
    }
  }

  let cleanup: Record<string, unknown> = {};
  let needsCreatedAt = false;
  let existingStatus: string | undefined;
  let existingData: Record<string, unknown> = {};
  try {
    ({ cleanup, needsCreatedAt, existingStatus, existingData } = await buildLegacyInvoiceCleanup(id));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
  if (existingStatus === 'Paid' || existingStatus === 'Cancelled') {
    throw new Error(`Invoice is ${existingStatus} and cannot be edited.`);
  }

  const patch: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (!Object.prototype.hasOwnProperty.call(existingData, key) || !valuesEqual(existingData[key], value)) {
      patch[key] = value;
    }
  }
  const changedKeys = Object.keys(patch);
  if (changedKeys.length === 0 && Object.keys(cleanup).length === 0 && !needsCreatedAt) {
    return;
  }

  let woOwnerMatch = 'na';
  if (fields.workOrderId) {
    try {
      const woSnap = await getDoc(doc(db, 'workOrders', fields.workOrderId));
      woOwnerMatch = woSnap.exists()
        ? String(woSnap.data()?.ownerId === existingData.ownerId)
        : 'missing';
    } catch {
      woOwnerMatch = 'read-err';
    }
  }

  try {
    await updateDoc(doc(db, 'invoices', id), {
      ...patch,
      ...cleanup,
      ...(needsCreatedAt ? { createdAt: serverTimestamp() } : {}),
      updatedAt: serverTimestamp(),
    });
    notifyFirebaseRefresh('invoices');
  } catch (error) {
    const errorCode =
      error && typeof error === 'object' && 'code' in error
        ? String((error as { code?: unknown }).code)
        : 'unknown';
    const diag = diagnoseInvoicePayloadLocally(
      id,
      auth.currentUser?.uid,
      auth.currentUser?.emailVerified,
      tokenEmailVerified,
      signInProvider,
      existingData,
      fields,
      woOwnerMatch,
      needsCreatedAt,
      Object.keys(cleanup).length,
      errorCode,
    );
    const patchInfo = `changed=[${changedKeys.join('|')}]`;
    const wrapped =
      error instanceof Error
        ? new Error(`${error.message} (${diag},${patchInfo})`)
        : new Error(`${String(error)} (${diag},${patchInfo})`);
    handleFirestoreError(wrapped, OperationType.UPDATE, path);
  }
}

export async function updateInvoiceStatus(
  id: string,
  status: InvoiceStatus,
  gstHold?: {
    gstHoldStatus: InvoiceGstHoldStatus;
    gstHoldAmount: number;
    releasedDate?: string;
    bankAccountId?: string;
    bankAccountName?: string;
  },
): Promise<void> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return updateInvoiceStatusMaria(id, status, gstHold);
  }
  const path = `invoices/${id}`;

  let cleanup: Record<string, unknown> = {};
  let needsCreatedAt = false;
  let existingStatus: string | undefined;
  let existingData: Record<string, unknown> = {};
  try {
    ({ cleanup, needsCreatedAt, existingStatus, existingData } = await buildLegacyInvoiceCleanup(id));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
  if (existingStatus === 'Paid' || existingStatus === 'Cancelled') {
    throw new Error(`Invoice is ${existingStatus} and cannot be updated.`);
  }

  const calc = computeApdclBillCalculation({
    totalTaxableAmount: Number(existingData.totalTaxableAmount ?? 0),
    totalCgstAmount: Number(existingData.totalCgstAmount ?? 0),
    totalSgstAmount: Number(existingData.totalSgstAmount ?? 0),
    totalAmount: Number(existingData.roundedOffTotal ?? existingData.totalInvoiceValue ?? 0),
  });
  const existingHoldStatus: InvoiceGstHoldStatus | undefined =
    existingData.gstHoldStatus === 'Held' || existingData.gstHoldStatus === 'Released'
      ? (existingData.gstHoldStatus as InvoiceGstHoldStatus)
      : undefined;
  const gstHoldStatus: InvoiceGstHoldStatus =
    status === 'Cancelled'
      ? 'None'
      : gstHold?.gstHoldStatus ??
        existingHoldStatus ??
        (status === 'Paid' && calc.gstOnHoldAmount > 0 ? 'Held' : 'None');
  const gstHoldAmount =
    status === 'Cancelled' || gstHoldStatus === 'None'
      ? 0
      : toNonNegNumber(gstHold?.gstHoldAmount ?? calc.gstOnHoldAmount);
  const rawReleasedDate = String(gstHold?.releasedDate ?? '');
  const gstReleasedDate =
    status === 'Paid' && gstHoldStatus === 'Released' && isValidOptionalDateStr(rawReleasedDate)
      ? rawReleasedDate
      : '';
  const gstReleasedBankAccountId =
    status === 'Paid' && gstHoldStatus === 'Released'
      ? clampString(String(gstHold?.bankAccountId ?? ''), BLUEPRINT_LIMITS.id.maxLength)
      : '';
  const gstReleasedBankName =
    status === 'Paid' && gstHoldStatus === 'Released' && gstReleasedBankAccountId
      ? clampString(String(gstHold?.bankAccountName ?? ''), 160)
      : '';

  try {
    await updateDoc(doc(db, 'invoices', id), {
      status,
      gstHoldStatus,
      gstHoldAmount,
      gstReleasedDate,
      gstReleasedBankAccountId,
      gstReleasedBankName,
      ...cleanup,
      ...(needsCreatedAt ? { createdAt: serverTimestamp() } : {}),
      updatedAt: serverTimestamp(),
    });
    notifyFirebaseRefresh('invoices');
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function releaseInvoiceGst(
  id: string,
  input: {
    releasedDate: string;
    bankAccountId: string;
    bankAccountName: string;
    gstHoldAmount?: number;
  },
): Promise<void> {
  assertAdminAccess();
  if (!isValidDateStr(input.releasedDate)) {
    throw new Error('GST Release Date must use YYYY-MM-DD format.');
  }
  if (IS_MARIADB_MODE) {
    return releaseInvoiceGstMaria(id, input);
  }
  const path = `invoices/${id}`;
  let existingData: Record<string, unknown> = {};
  try {
    const snap = await getDoc(doc(db, 'invoices', id));
    if (!snap.exists()) {
      throw new Error('Invoice record could not be found.');
    }
    existingData = snap.data() as Record<string, unknown>;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
  if (existingData.status !== 'Paid') {
    throw new Error('GST can only be released after the invoice is marked Paid.');
  }
  if (existingData.gstHoldStatus === 'Released') {
    throw new Error('Held GST has already been released for this invoice.');
  }

  const calc = computeApdclBillCalculation({
    totalTaxableAmount: Number(existingData.totalTaxableAmount ?? 0),
    totalCgstAmount: Number(existingData.totalCgstAmount ?? 0),
    totalSgstAmount: Number(existingData.totalSgstAmount ?? 0),
    totalAmount: Number(existingData.roundedOffTotal ?? existingData.totalInvoiceValue ?? 0),
  });
  const existingHoldAmt =
    typeof existingData.gstHoldAmount === 'number' && Number.isFinite(existingData.gstHoldAmount)
      ? toNonNegNumber(existingData.gstHoldAmount)
      : calc.gstOnHoldAmount;
  const gstHoldAmount =
    typeof input.gstHoldAmount === 'number' && Number.isFinite(input.gstHoldAmount)
      ? toNonNegNumber(input.gstHoldAmount)
      : existingHoldAmt;
  const bankAccountId = clampString(String(input.bankAccountId ?? ''), BLUEPRINT_LIMITS.id.maxLength);
  const bankAccountName = clampString(String(input.bankAccountName ?? ''), 160);

  try {
    await updateDoc(doc(db, 'invoices', id), {
      gstHoldStatus: 'Released',
      gstHoldAmount,
      gstReleasedDate: input.releasedDate,
      gstReleasedBankAccountId: bankAccountId,
      gstReleasedBankName: bankAccountName,
      updatedAt: serverTimestamp(),
    });
    notifyFirebaseRefresh('invoices');
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteInvoice(id: string): Promise<void> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return deleteInvoiceMaria(id);
  }
  const path = `invoices/${id}`;
  try {
    await deleteDoc(doc(db, 'invoices', id));
    notifyFirebaseRefresh('invoices');
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// -----------------------------------------------------------------------------
// Project Bill Operations (Landscape Supply & Erection Bill)
// -----------------------------------------------------------------------------
export interface ProjectBillInput {
  workOrderId: string;
  nameOfWork: string;
  contractorName?: string;
  workOrderNo: string;
  gstNo?: string;
  billNo: string;
  poNo: string;
  bookNo: string;
  pageNo: string;
  items: {
    slNo: string;
    description: string;
    bookNo?: string;
    pageNo?: string;
    unit: string;
    qty: number | string;
    supplyUnitPrice: number | string;
    erectionUnitPrice: number | string;
  }[];
  cgstRate?: number | string;
  sgstRate?: number | string;
  amountInWords?: string;
}

function buildSanitizedProjectBillFields(input: ProjectBillInput) {
  const nameOfWork = clampString(input.nameOfWork, BLUEPRINT_LIMITS.ProjectBill.nameOfWork.maxLength);
  if (!nameOfWork) throw new Error('Name of Work is required.');
  const billNo = clampString(input.billNo, BLUEPRINT_LIMITS.ProjectBill.billNo.maxLength);
  if (!billNo) throw new Error('Bill No is required.');

  const sanitizedItems = input.items
    .slice(0, BLUEPRINT_LIMITS.ProjectBill.maxItems)
    .map((raw, idx) =>
      computeProjectBillLineItem({
        ...raw,
        slNo: raw.slNo && raw.slNo.trim() ? raw.slNo : String(idx + 1),
      }),
    )
    .filter((item) => item.description.length > 0);

  if (sanitizedItems.length === 0) {
    throw new Error('At least one line item with Description of Work is required.');
  }

  const cgstRate =
    input.cgstRate !== undefined && input.cgstRate !== ''
      ? input.cgstRate
      : DEFAULT_BILL_PROFILE.defaultCgstRate;
  const sgstRate =
    input.sgstRate !== undefined && input.sgstRate !== ''
      ? input.sgstRate
      : DEFAULT_BILL_PROFILE.defaultSgstRate;

  const totals = computeProjectBillTotals(sanitizedItems, cgstRate, sgstRate);
  const autoWords = numberToIndianRupeesWords(totals.roundedOffTotal);
  const amountInWords = clampString(
    input.amountInWords && input.amountInWords.trim().length > 0 ? input.amountInWords : autoWords,
    BLUEPRINT_LIMITS.ProjectBill.amountInWords.maxLength,
  );

  const workOrderId = clampString(input.workOrderId || '', BLUEPRINT_LIMITS.id.maxLength);
  const contractorName =
    clampString(
      input.contractorName || DEFAULT_BILL_PROFILE.contractorName,
      BLUEPRINT_LIMITS.ProjectBill.contractorName.maxLength,
    ) || DEFAULT_BILL_PROFILE.contractorName;
  const gstNo =
    clampString(
      (input.gstNo || DEFAULT_BILL_PROFILE.gstNo).toUpperCase(),
      BLUEPRINT_LIMITS.ProjectBill.gstNo.maxLength,
    ) || DEFAULT_BILL_PROFILE.gstNo;

  return {
    workOrderId,
    nameOfWork,
    contractorName,
    workOrderNo: clampString(input.workOrderNo || '', BLUEPRINT_LIMITS.ProjectBill.workOrderNo.maxLength),
    gstNo,
    billNo,
    poNo: clampString(input.poNo || '', BLUEPRINT_LIMITS.ProjectBill.poNo.maxLength),
    bookNo: clampString(input.bookNo || '', BLUEPRINT_LIMITS.ProjectBill.bookNo.maxLength),
    pageNo: clampString(input.pageNo || '', BLUEPRINT_LIMITS.ProjectBill.pageNo.maxLength),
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

export async function createProjectBill(uid: string, input: ProjectBillInput): Promise<string> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return createProjectBillMaria(input);
  }
  const id = makeId('bill');
  const path = `projectBills/${id}`;
  const fields = buildSanitizedProjectBillFields(input);

  try {
    await setDoc(doc(db, 'projectBills', id), {
      ownerId: uid,
      ...fields,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    notifyFirebaseRefresh('projectBills');
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
    throw error;
  }
}

export async function updateProjectBill(id: string, input: ProjectBillInput): Promise<void> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return updateProjectBillMaria(id, input);
  }
  const path = `projectBills/${id}`;
  const fields = buildSanitizedProjectBillFields(input);

  try {
    await updateDoc(doc(db, 'projectBills', id), {
      ...fields,
      updatedAt: serverTimestamp(),
    });
    notifyFirebaseRefresh('projectBills');
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteProjectBill(id: string): Promise<void> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return deleteProjectBillMaria(id);
  }
  const path = `projectBills/${id}`;
  try {
    await deleteDoc(doc(db, 'projectBills', id));
    notifyFirebaseRefresh('projectBills');
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// -----------------------------------------------------------------------------
// Explicit Sample Dataset Seeding (3 sequential batches so parent exists() passes)
// -----------------------------------------------------------------------------
export async function seedSampleOperationsData(uid: string, workspaceExists: boolean): Promise<void> {
  assertAdminAccess();
  if (IS_MARIADB_MODE) {
    return seedSampleOperationsDataMaria();
  }
  const wo1Id = makeId('wo');
  const wo2Id = makeId('wo');
  const ven1Id = makeId('ven');
  const ven2Id = makeId('ven');

  try {
    // Batch 1: Parent documents (WorkOrders, Vendors, Inventory, Workspace)
    const batch1 = writeBatch(db);

    if (!workspaceExists) {
      batch1.set(doc(db, 'workspaces', uid), {
        ownerId: uid,
        companyName: 'Apex Civil & Infra Projects Ltd.',
        companyAddress: 'Plot 42, Industrial Estate Phase II, Pune 411026',
        currencyCode: 'INR',
        seeded: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      batch1.update(doc(db, 'workspaces', uid), {
        seeded: true,
        updatedAt: serverTimestamp(),
      });
    }

    batch1.set(doc(db, 'workOrders', wo1Id), {
      ownerId: uid,
      workOrderNo: 'WO-2026-101',
      workOrderDate: '2026-08-25',
      poNumber: 'PO-2026-4412',
      poDate: '2026-09-05',
      title: 'Substation Civil Foundation & Cable Trenching',
      clientName: 'State Power Transmission Corp.',
      contractValue: 2850000,
      startDate: '2026-09-01',
      targetDate: '2027-02-28',
      status: 'Active',
      notes: 'Phase 1 foundation RCC work and perimeter drainage.',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch1.set(doc(db, 'workOrders', wo2Id), {
      ownerId: uid,
      workOrderNo: 'WO-2026-108',
      workOrderDate: '2026-10-10',
      poNumber: 'PO-2026-4509',
      poDate: '2026-10-18',
      title: 'Municipal Water Pipeline Booster Pump House',
      clientName: 'Metro Water Supply Board',
      contractValue: 1640000,
      startDate: '2026-10-15',
      targetDate: '2027-01-30',
      status: 'Active',
      notes: 'Structural steel truss and electromechanical bay.',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch1.set(doc(db, 'vendors', ven1Id), {
      ownerId: uid,
      vendorName: 'Shree Concrete & Aggregates Co.',
      contactPerson: 'Rajesh Kulkarni',
      phone: '+91 98220 44112',
      category: 'Cement & Concrete',
      gstOrTaxId: '27AABCS1429B1Z5',
      openingBalance: 45000,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch1.set(doc(db, 'vendors', ven2Id), {
      ownerId: uid,
      vendorName: 'Vardhman Steel & Rebar Traders',
      contactPerson: 'Anil Deshmukh',
      phone: '+91 98901 77234',
      category: 'Steel & Rebar',
      gstOrTaxId: '27AAACV8821K1Z2',
      openingBalance: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch1.set(doc(db, 'inventoryItems', makeId('inv')), {
      ownerId: uid,
      sku: 'CEM-OPC53',
      name: 'OPC 53 Grade Cement (50kg)',
      category: 'Cement & Concrete',
      unit: 'Bags',
      quantity: 320,
      minThreshold: 150,
      unitCost: 410,
      workOrderNo: 'WO-2026-101',
      lastUpdatedDate: '2026-12-14',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch1.set(doc(db, 'inventoryItems', makeId('inv')), {
      ownerId: uid,
      sku: 'STL-TMT16',
      name: 'Fe-500D TMT Rebar 16mm',
      category: 'Steel & Rebar',
      unit: 'MT',
      quantity: 4.5,
      minThreshold: 6,
      unitCost: 62500,
      workOrderNo: 'WO-2026-101',
      lastUpdatedDate: '2026-12-15',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch1.set(doc(db, 'inventoryItems', makeId('inv')), {
      ownerId: uid,
      sku: 'ELC-ARM4C',
      name: '4-Core Armoured Copper Cable 25sqmm',
      category: 'Electrical',
      unit: 'Meters',
      quantity: 480,
      minThreshold: 200,
      unitCost: 540,
      workOrderNo: 'WO-2026-108',
      lastUpdatedDate: '2026-12-12',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await batch1.commit();

    const po1Id = makeId('po');
    const po2Id = makeId('po');

    // Batch 2: Dependent documents referencing parent WorkOrders & Vendors
    const batch2 = writeBatch(db);

    batch2.set(doc(db, 'purchaseOrders', po1Id), {
      ownerId: uid,
      workOrderId: wo1Id,
      workOrderNo: 'WO-2026-101',
      poNumber: 'PO-2026-4412',
      poDate: '2026-09-05',
      poAmount: 1450000,
      description: 'Civil excavation, PCC bedding & transformer plinth',
      status: 'In Progress',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch2.set(doc(db, 'purchaseOrders', po2Id), {
      ownerId: uid,
      workOrderId: wo2Id,
      workOrderNo: 'WO-2026-108',
      poNumber: 'PO-2026-4509',
      poDate: '2026-10-18',
      poAmount: 920000,
      description: 'Booster pump foundation & suction manifold piping',
      status: 'Issued',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch2.set(doc(db, 'earnestMoney', makeId('emd')), {
      ownerId: uid,
      workOrderId: wo1Id,
      workOrderNo: 'WO-2026-101',
      instrumentNo: 'EMD-BG-90412',
      depositedAmount: 142500,
      depositDate: '2026-08-20',
      withdrawnAmount: 75000,
      withdrawalDate: '2026-11-30',
      status: 'Partially Withdrawn',
      remarks: '50% EMD released upon completion of foundation milestone.',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch2.set(doc(db, 'earnestMoney', makeId('emd')), {
      ownerId: uid,
      workOrderId: wo2Id,
      workOrderNo: 'WO-2026-108',
      instrumentNo: 'EMD-DD-77310',
      depositedAmount: 82000,
      depositDate: '2026-10-02',
      withdrawnAmount: 0,
      withdrawalDate: '',
      status: 'Held',
      remarks: 'Held against tender security deposit.',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch2.set(doc(db, 'labourPayments', makeId('lab')), {
      ownerId: uid,
      workOrderId: wo1Id,
      workOrderNo: 'WO-2026-101',
      workerName: 'Mahesh Patil & Gang (6 Masons)',
      trade: 'Mason',
      paymentDate: '2026-12-07',
      daysWorked: 0,
      dailyRate: 0,
      deductions: 0,
      totalAmount: 54600,
      initialPaid: 54600,
      balancePaidAmount: 0,
      balancePaymentDate: '',
      balanceVoucherNo: '',
      balancePayments: [],
      netPaid: 54600,
      balanceAmount: 0,
      paymentMode: 'Bank Transfer',
      voucherNo: 'LAB-VCH-089',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch2.set(doc(db, 'labourPayments', makeId('lab')), {
      ownerId: uid,
      workOrderId: wo2Id,
      workOrderNo: 'WO-2026-108',
      workerName: 'Suresh Yadav',
      trade: 'Welder',
      paymentDate: '2026-12-12',
      daysWorked: 0,
      dailyRate: 0,
      deductions: 0,
      totalAmount: 15000,
      initialPaid: 11000,
      balancePaidAmount: 0,
      balancePaymentDate: '',
      balanceVoucherNo: '',
      balancePayments: [],
      netPaid: 11000,
      balanceAmount: 4000,
      paymentMode: 'UPI',
      voucherNo: 'LAB-VCH-094',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch2.set(doc(db, 'vendorTransactions', makeId('vtx')), {
      ownerId: uid,
      vendorId: ven1Id,
      vendorName: 'Shree Concrete & Aggregates Co.',
      workOrderNo: 'WO-2026-101',
      txType: 'Purchase',
      txDate: '2026-11-18',
      baseAmount: 210169.49,
      gstAmount: 37830.51,
      amount: 248000,
      referenceNo: 'INV-SC-8821',
      paymentMode: 'Credit',
      description: 'RMC M25 Grade Concrete 40 CuM + 200 Cement Bags',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch2.set(doc(db, 'vendorTransactions', makeId('vtx')), {
      ownerId: uid,
      vendorId: ven1Id,
      vendorName: 'Shree Concrete & Aggregates Co.',
      workOrderNo: 'WO-2026-101',
      txType: 'Payment',
      txDate: '2026-12-05',
      baseAmount: 0,
      gstAmount: 0,
      amount: 180000,
      referenceNo: 'UTR-991048271',
      paymentMode: 'NEFT',
      description: 'Part settlement against INV-SC-8821 & opening balance',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch2.set(doc(db, 'vendorTransactions', makeId('vtx')), {
      ownerId: uid,
      vendorId: ven2Id,
      vendorName: 'Vardhman Steel & Rebar Traders',
      workOrderNo: 'WO-2026-101',
      txType: 'Purchase',
      txDate: '2026-11-26',
      baseAmount: 317796.61,
      gstAmount: 57203.39,
      amount: 375000,
      referenceNo: 'INV-VS-3019',
      paymentMode: 'Credit',
      description: '6 MT Fe-500D TMT Rebar (12mm & 16mm)',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch2.set(doc(db, 'vendorTransactions', makeId('vtx')), {
      ownerId: uid,
      vendorId: ven2Id,
      vendorName: 'Vardhman Steel & Rebar Traders',
      workOrderNo: 'WO-2026-101',
      txType: 'Payment',
      txDate: '2026-12-10',
      baseAmount: 0,
      gstAmount: 0,
      amount: 200000,
      referenceNo: 'CHQ-550192',
      paymentMode: 'Cheque',
      description: 'First tranche payment against INV-VS-3019',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch2.set(doc(db, 'projectExpenses', makeId('exp')), {
      ownerId: uid,
      workOrderId: wo1Id,
      workOrderNo: 'WO-2026-101',
      expenseDate: '2026-12-03',
      category: 'Equipment Rental',
      title: 'JCB Excavator & Dewatering Pump Hire (6 Days)',
      paidTo: 'Sahyadri Earthmovers',
      amount: 42500,
      paymentMode: 'Bank Transfer',
      status: 'Paid',
      voucherNo: 'EXP-2026-041',
      remarks: 'Foundation trench dewatering and backfilling.',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch2.set(doc(db, 'projectExpenses', makeId('exp')), {
      ownerId: uid,
      workOrderId: wo2Id,
      workOrderNo: 'WO-2026-108',
      expenseDate: '2026-12-09',
      category: 'Site Fuel & Transport',
      title: 'Diesel Generator Fuel & Material Cartage',
      paidTo: 'Highway Fuel Station',
      amount: 18750,
      paymentMode: 'UPI',
      status: 'Paid',
      voucherNo: 'EXP-2026-047',
      remarks: 'Site DG operation and pump flange delivery.',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch2.set(doc(db, 'loans', makeId('ln')), {
      ownerId: uid,
      borrowerName: 'Rameshwar Constructions (Sub-Contractor)',
      loanAmount: 120000,
      loanDate: '2026-11-10',
      customFieldLabel: 'Site / Purpose',
      customFieldValue: 'WO-2026-101 Shuttering Advance',
      paidAmount: 75000,
      paidDate: '2026-12-06',
      paymentMode: 'Bank Transfer',
      repayments: [
        { amount: 45000, paidDate: '2026-11-24', paymentMode: 'Bank Transfer' },
        { amount: 30000, paidDate: '2026-12-06', paymentMode: 'UPI' },
      ],
      paymentDetails: 'NEFT UTR-55190234 & UPI part settlements against bill.',
      status: 'Partially Paid',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch2.set(doc(db, 'loans', makeId('ln')), {
      ownerId: uid,
      borrowerName: 'Prakash Jadhav (Site Supervisor)',
      loanAmount: 35000,
      loanDate: '2026-12-01',
      customFieldLabel: 'Repayment Terms',
      customFieldValue: 'Monthly salary recovery (2 installments)',
      paidAmount: 0,
      paidDate: '',
      paymentMode: 'Bank Transfer',
      repayments: [],
      paymentDetails: 'Scheduled for recovery from Dec & Jan payroll.',
      status: 'Pending',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await batch2.commit();

    // Batch 3: Security Deposits referencing both WorkOrder and PurchaseOrder
    const batch3 = writeBatch(db);

    batch3.set(doc(db, 'securityDeposits', makeId('sd')), {
      ownerId: uid,
      workOrderId: wo1Id,
      workOrderNo: 'WO-2026-101',
      poId: po1Id,
      poNumber: 'PO-2026-4412',
      circleName: 'GEC-I',
      subDivisionName: '33/11 KV Central Sub-Division',
      commencementDate: '2026-09-10',
      completionDate: '2026-12-05',
      cbNo: 'CB-1104/26',
      cbDate: '2026-12-08',
      mbPageNo: 'MB-14 / Pg 42-48',
      totalBillValue: 1450000,
      securityAmount: 145000,
      status: 'Held',
      remarks: '10% Security Money retained against final substation feeder bill.',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch3.set(doc(db, 'securityDeposits', makeId('sd')), {
      ownerId: uid,
      workOrderId: wo2Id,
      workOrderNo: 'WO-2026-108',
      poId: po2Id,
      poNumber: 'PO-2026-4509',
      circleName: 'GEC-II',
      subDivisionName: 'North Industrial Electrical Sub-Division',
      commencementDate: '2026-10-22',
      completionDate: '2026-12-12',
      cbNo: 'CB-1189/26',
      cbDate: '2026-12-14',
      mbPageNo: 'MB-19 / Pg 11-16',
      totalBillValue: 920004,
      securityAmount: 92000,
      status: 'Held',
      remarks: '10% Security Money against HT line augmentation bill.',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await batch3.commit();
    notifyFirebaseRefresh();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'seedSampleOperationsData');
  }
}
