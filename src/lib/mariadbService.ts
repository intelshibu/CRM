import { useEffect, useState } from 'react';
import {
  deleteDocumentFile,
  getDocumentFile,
  saveDocumentBlob,
  saveDocumentFile,
} from './documentStorage';
import {
  apiFetchBlob,
  apiRequest,
  notifyOperationsRefresh,
  subscribeOperationsRefresh,
} from './mariadbClient';
import type {
  BankAccount,
  BankTransaction,
  CurrencyCode,
  EarnestMoney,
  EarnestMoneyStatus,
  FirmDocument,
  GstPayment,
  GstTdsReceipt,
  IncomeTaxRecord,
  InventoryItem,
  Invoice,
  InvoiceStatus,
  LabourCessRecord,
  LabourPayment,
  Loan,
  LoanExpense,
  LoanRepaymentEntry,
  PettyCashEntry,
  ProjectBill,
  ProjectExpense,
  PurchaseOrder,
  PurchaseOrderStatus,
  SecurityDeposit,
  SecurityDepositStatus,
  Vendor,
  VendorTransaction,
  WorkOrder,
  WorkOrderStatus,
  WorkspaceProfile,
} from '../types/domain';
import type { InvoiceInput, OperationsState, ProjectBillInput } from './firestoreService';

type OperationsSnapshot = Omit<OperationsState, 'loading'>;

const mariaBankPatchListeners = new Set<(id: string, fields: Omit<BankAccount, 'id' | 'ownerId'>) => void>();

function emitMariaBankPatch(id: string, fields: Omit<BankAccount, 'id' | 'ownerId'>): void {
  for (const cb of mariaBankPatchListeners) {
    cb(id, fields);
  }
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const SLICE = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += SLICE) {
    binary += String.fromCharCode(...bytes.subarray(i, Math.min(i + SLICE, bytes.length)));
  }
  return btoa(binary);
}

export function useMariaOperationsData(
  enabled: boolean,
  authReady: boolean,
  uid: string | undefined,
): OperationsState {
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<OperationsSnapshot>({
    workspace: null,
    workOrders: [],
    purchaseOrders: [],
    earnestMoney: [],
    securityDeposits: [],
    inventoryItems: [],
    labourPayments: [],
    vendors: [],
    vendorTransactions: [],
    gstPayments: [],
    gstTdsReceipts: [],
    incomeTaxRecords: [],
    labourCessRecords: [],
    projectExpenses: [],
    pettyCashEntries: [],
    loans: [],
    loanExpenses: [],
    bankAccounts: [],
    bankTransactions: [],
    firmDocuments: [],
    invoices: [],
    projectBills: [],
  });

  useEffect(() => {
    if (!enabled || !authReady || !uid) {
      setLoading(false);
      setData({
        workspace: null,
        workOrders: [],
        purchaseOrders: [],
        earnestMoney: [],
        securityDeposits: [],
        inventoryItems: [],
        labourPayments: [],
        vendors: [],
        vendorTransactions: [],
        gstPayments: [],
        gstTdsReceipts: [],
        incomeTaxRecords: [],
        labourCessRecords: [],
        projectExpenses: [],
        pettyCashEntries: [],
        loans: [],
        loanExpenses: [],
        bankAccounts: [],
        bankTransactions: [],
        firmDocuments: [],
        invoices: [],
        projectBills: [],
      });
      return;
    }

    let cancelled = false;
    let initialLoad = true;
    let inFlight = false;
    let pendingRefresh = false;
    let lastFetchAt = 0;

    const load = async (force = false) => {
      const now = Date.now();
      if (inFlight) {
        if (force) {
          pendingRefresh = true;
        }
        return;
      }
      if (!force && !initialLoad && now - lastFetchAt < 1500) return;
      inFlight = true;
      lastFetchAt = now;
      if (initialLoad) {
        setLoading(true);
      }
      try {
        const snapshot = await apiRequest<OperationsSnapshot>('/api/operations');
        if (!cancelled) {
          setData({
            ...snapshot,
            gstTdsReceipts: Array.isArray(snapshot.gstTdsReceipts)
              ? snapshot.gstTdsReceipts
              : [],
            incomeTaxRecords: Array.isArray(snapshot.incomeTaxRecords)
              ? snapshot.incomeTaxRecords
              : [],
            labourCessRecords: Array.isArray(snapshot.labourCessRecords)
              ? snapshot.labourCessRecords
              : [],
          });
        }
      } catch (err) {
        console.error('Failed to load MariaDB operations snapshot:', err);
      } finally {
        inFlight = false;
        if (!cancelled) {
          setLoading(false);
          initialLoad = false;
          if (pendingRefresh) {
            pendingRefresh = false;
            void load(true);
          }
        }
      }
    };

    const handleBankPatch = (id: string, fields: Omit<BankAccount, 'id' | 'ownerId'>) => {
      if (cancelled) return;
      setData((prev) => ({
        ...prev,
        bankAccounts: prev.bankAccounts.map((acc) =>
          acc.id === id ? { ...acc, ...fields } : acc,
        ),
      }));
    };

    const handleFocus = () => {
      void load(false);
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void load(false);
      }
    };

    void load(true);
    const unsub = subscribeOperationsRefresh(() => {
      void load(true);
    });
    mariaBankPatchListeners.add(handleBankPatch);
    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      cancelled = true;
      unsub();
      mariaBankPatchListeners.delete(handleBankPatch);
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [enabled, authReady, uid]);

  return { loading, ...data };
}

export async function upsertWorkspaceProfileMaria(input: {
  companyName: string;
  companyAddress: string;
  currencyCode: CurrencyCode;
  seeded?: boolean;
}): Promise<void> {
  await apiRequest('/api/workspace', {
    method: 'PUT',
    body: JSON.stringify(input),
  });
  notifyOperationsRefresh();
}

export async function updateCustomLoanClientNamesMaria(names: string[]): Promise<void> {
  await apiRequest('/api/workspace/custom-loan-clients', {
    method: 'PATCH',
    body: JSON.stringify({ customLoanClientNames: names }),
  });
  notifyOperationsRefresh();
}

export async function updateRecordOperatorsMaria(
  collection:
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
    | 'petty-cash',
  id: string,
  operatorIds: string[],
  operatorNames: string[],
): Promise<void> {
  await apiRequest(`/api/${collection}/${encodeURIComponent(id)}/operators`, {
    method: 'PATCH',
    body: JSON.stringify({ operatorIds, operatorNames }),
  });
  notifyOperationsRefresh();
}

export async function createWorkOrderMaria(
  input: Omit<WorkOrder, 'id' | 'ownerId'>,
  file?: File | null,
): Promise<string> {
  const res = await apiRequest<{ id: string }>('/api/work-orders', {
    method: 'POST',
    body: JSON.stringify({
      ...input,
      fileName: file ? file.name : input.fileName ?? '',
      fileType: file ? file.type || 'application/pdf' : input.fileType ?? '',
      fileSize: file ? file.size : input.fileSize ?? 0,
    }),
  });
  if (file) {
    await saveDocumentFile(res.id, file);
    await attachWorkOrderFileMaria(res.id, file);
  } else {
    notifyOperationsRefresh();
  }
  return res.id;
}

export async function updateWorkOrderMaria(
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
  >,
  file?: File | null,
): Promise<void> {
  await apiRequest(`/api/work-orders/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
  if (file) {
    await attachWorkOrderFileMaria(id, file);
  } else {
    notifyOperationsRefresh();
  }
}

export async function attachWorkOrderFileMaria(
  id: string,
  file: File,
): Promise<void> {
  const dataBase64 = arrayBufferToBase64(await file.arrayBuffer());
  await saveDocumentFile(id, file);
  await apiRequest<{ ok: boolean }>(`/api/work-orders/${encodeURIComponent(id)}/file`, {
    method: 'POST',
    body: JSON.stringify({
      fileName: file.name,
      fileType: file.type || 'application/pdf',
      dataBase64,
    }),
  });
  notifyOperationsRefresh();
}

export async function downloadWorkOrderFileFromMaria(
  entry: Pick<WorkOrder, 'id' | 'fileName' | 'fileType'>,
): Promise<{ fileName: string; fileType: string; blob: Blob } | null> {
  const blob = await apiFetchBlob(`/api/work-orders/${encodeURIComponent(entry.id)}/file`);
  if (!blob) return null;
  const fileName = entry.fileName || 'work-order.pdf';
  const fileType = entry.fileType || blob.type || 'application/pdf';
  await saveDocumentBlob(entry.id, blob, fileName, fileType);
  return { fileName, fileType, blob };
}

export async function updateWorkOrderStatusMaria(
  id: string,
  status: WorkOrderStatus,
): Promise<void> {
  await apiRequest(`/api/work-orders/${encodeURIComponent(id)}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  });
  notifyOperationsRefresh();
}

export async function deleteWorkOrderMaria(id: string): Promise<void> {
  await apiRequest(`/api/work-orders/${encodeURIComponent(id)}`, { method: 'DELETE' });
  await deleteDocumentFile(id);
  notifyOperationsRefresh();
}

export async function createPurchaseOrderMaria(
  input: Omit<PurchaseOrder, 'id' | 'ownerId'>,
): Promise<string> {
  const res = await apiRequest<{ id: string }>('/api/purchase-orders', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  notifyOperationsRefresh();
  return res.id;
}

export async function updatePurchaseOrderMaria(
  id: string,
  input: Pick<PurchaseOrder, 'poNumber' | 'poDate' | 'poAmount' | 'description' | 'status'>,
): Promise<void> {
  await apiRequest(`/api/purchase-orders/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
  notifyOperationsRefresh();
}

export async function updatePurchaseOrderStatusMaria(
  id: string,
  status: PurchaseOrderStatus,
): Promise<void> {
  await apiRequest(`/api/purchase-orders/${encodeURIComponent(id)}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  });
  notifyOperationsRefresh();
}

export async function deletePurchaseOrderMaria(id: string): Promise<void> {
  await apiRequest(`/api/purchase-orders/${encodeURIComponent(id)}`, { method: 'DELETE' });
  notifyOperationsRefresh();
}

export async function createEarnestMoneyMaria(
  input: Omit<EarnestMoney, 'id' | 'ownerId'>,
  file?: File | null,
): Promise<string> {
  const res = await apiRequest<{ id: string }>('/api/earnest-money', {
    method: 'POST',
    body: JSON.stringify({
      ...input,
      fileName: file ? file.name : input.fileName ?? '',
      fileType: file ? file.type || 'application/pdf' : input.fileType ?? '',
      fileSize: file ? file.size : input.fileSize ?? 0,
    }),
  });
  if (file) {
    await saveDocumentFile(res.id, file);
    await attachEarnestMoneyFileMaria(res.id, file);
  } else {
    notifyOperationsRefresh();
  }
  return res.id;
}

export async function attachEarnestMoneyFileMaria(
  id: string,
  file: File,
): Promise<void> {
  const dataBase64 = arrayBufferToBase64(await file.arrayBuffer());
  await saveDocumentFile(id, file);
  await apiRequest<{ ok: boolean }>(`/api/earnest-money/${encodeURIComponent(id)}/file`, {
    method: 'POST',
    body: JSON.stringify({
      fileName: file.name,
      fileType: file.type || 'application/pdf',
      dataBase64,
    }),
  });
  notifyOperationsRefresh();
}

export async function downloadEarnestMoneyFileFromMaria(
  entry: Pick<EarnestMoney, 'id' | 'fileName' | 'fileType'>,
): Promise<{ fileName: string; fileType: string; blob: Blob } | null> {
  const blob = await apiFetchBlob(`/api/earnest-money/${encodeURIComponent(entry.id)}/file`);
  if (!blob) return null;
  const fileName = entry.fileName || 'emd-copy.pdf';
  const fileType = entry.fileType || blob.type || 'application/pdf';
  await saveDocumentBlob(entry.id, blob, fileName, fileType);
  return { fileName, fileType, blob };
}

export async function recordEarnestWithdrawalMaria(
  id: string,
  input: {
    withdrawnAmount: number;
    withdrawalDate: string;
    status: EarnestMoneyStatus;
    remarks: string;
  },
): Promise<void> {
  await apiRequest(`/api/earnest-money/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
  notifyOperationsRefresh();
}

export async function deleteEarnestMoneyMaria(id: string): Promise<void> {
  await apiRequest(`/api/earnest-money/${encodeURIComponent(id)}`, { method: 'DELETE' });
  await deleteDocumentFile(id);
  notifyOperationsRefresh();
}

export async function createSecurityDepositMaria(
  input: Omit<SecurityDeposit, 'id' | 'ownerId' | 'securityAmount'>,
): Promise<string> {
  const res = await apiRequest<{ id: string }>('/api/security-deposits', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  notifyOperationsRefresh();
  return res.id;
}

export async function updateSecurityDepositStatusMaria(
  id: string,
  status: SecurityDepositStatus,
  remarks: string,
): Promise<void> {
  await apiRequest(`/api/security-deposits/${encodeURIComponent(id)}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status, remarks }),
  });
  notifyOperationsRefresh();
}

export async function updateSecurityDepositMaria(
  id: string,
  input: Omit<SecurityDeposit, 'id' | 'ownerId' | 'securityAmount'>,
): Promise<void> {
  await apiRequest(`/api/security-deposits/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
  notifyOperationsRefresh();
}

export async function deleteSecurityDepositMaria(id: string): Promise<void> {
  await apiRequest(`/api/security-deposits/${encodeURIComponent(id)}`, { method: 'DELETE' });
  notifyOperationsRefresh();
}

export async function createInventoryItemMaria(
  input: Omit<InventoryItem, 'id' | 'ownerId'>,
): Promise<string> {
  const res = await apiRequest<{ id: string }>('/api/inventory-items', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  notifyOperationsRefresh();
  return res.id;
}

export async function updateInventoryItemMaria(
  id: string,
  input: Omit<InventoryItem, 'id' | 'ownerId'>,
): Promise<void> {
  await apiRequest(`/api/inventory-items/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
  notifyOperationsRefresh();
}

export async function adjustInventoryQuantityMaria(id: string, nextQuantity: number): Promise<void> {
  await apiRequest(`/api/inventory-items/${encodeURIComponent(id)}/quantity`, {
    method: 'PATCH',
    body: JSON.stringify({ quantity: nextQuantity }),
  });
  notifyOperationsRefresh();
}

export async function deleteInventoryItemMaria(id: string): Promise<void> {
  await apiRequest(`/api/inventory-items/${encodeURIComponent(id)}`, { method: 'DELETE' });
  notifyOperationsRefresh();
}

export async function createLabourPaymentMaria(
  input: Omit<LabourPayment, 'id' | 'ownerId'>,
): Promise<string> {
  const res = await apiRequest<{ id: string }>('/api/labour-payments', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  notifyOperationsRefresh();
  return res.id;
}

export async function updateLabourPaymentMaria(
  id: string,
  input: Omit<LabourPayment, 'id' | 'ownerId' | 'workOrderId' | 'workOrderNo'>,
): Promise<void> {
  await apiRequest(`/api/labour-payments/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
  notifyOperationsRefresh();
}

export async function deleteLabourPaymentMaria(id: string): Promise<void> {
  await apiRequest(`/api/labour-payments/${encodeURIComponent(id)}`, { method: 'DELETE' });
  notifyOperationsRefresh();
}

export async function createVendorMaria(input: Omit<Vendor, 'id' | 'ownerId'>): Promise<string> {
  const res = await apiRequest<{ id: string }>('/api/vendors', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  notifyOperationsRefresh();
  return res.id;
}

export async function updateVendorMaria(
  id: string,
  input: Omit<Vendor, 'id' | 'ownerId'>,
): Promise<void> {
  await apiRequest(`/api/vendors/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
  notifyOperationsRefresh();
}

export async function deleteVendorMaria(id: string): Promise<void> {
  await apiRequest(`/api/vendors/${encodeURIComponent(id)}`, { method: 'DELETE' });
  notifyOperationsRefresh();
}

export async function createVendorTransactionMaria(
  input: Omit<VendorTransaction, 'id' | 'ownerId'>,
): Promise<string> {
  const res = await apiRequest<{ id: string }>('/api/vendor-transactions', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  notifyOperationsRefresh();
  return res.id;
}

export async function updateVendorTransactionMaria(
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
  > & { projectExpenseId?: string },
): Promise<void> {
  await apiRequest(`/api/vendor-transactions/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
  notifyOperationsRefresh();
}

export async function deleteVendorTransactionMaria(id: string): Promise<void> {
  await apiRequest(`/api/vendor-transactions/${encodeURIComponent(id)}`, { method: 'DELETE' });
  notifyOperationsRefresh();
}

export async function createProjectExpenseMaria(
  input: Omit<ProjectExpense, 'id' | 'ownerId'>,
): Promise<string> {
  const res = await apiRequest<{ id: string }>('/api/project-expenses', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  notifyOperationsRefresh();
  return res.id;
}

export async function updateProjectExpenseMaria(
  id: string,
  input: Omit<ProjectExpense, 'id' | 'ownerId'>,
): Promise<void> {
  await apiRequest(`/api/project-expenses/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
  notifyOperationsRefresh();
}

export async function deleteProjectExpenseMaria(id: string): Promise<void> {
  await apiRequest(`/api/project-expenses/${encodeURIComponent(id)}`, { method: 'DELETE' });
  notifyOperationsRefresh();
}

export async function createPettyCashEntryMaria(
  input: Omit<PettyCashEntry, 'id' | 'ownerId'>,
): Promise<string> {
  const res = await apiRequest<{ id: string }>('/api/petty-cash', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  notifyOperationsRefresh();
  return res.id;
}

export async function updatePettyCashEntryMaria(
  id: string,
  input: Omit<PettyCashEntry, 'id' | 'ownerId'>,
): Promise<void> {
  await apiRequest(`/api/petty-cash/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
  notifyOperationsRefresh();
}

export async function deletePettyCashEntryMaria(id: string): Promise<void> {
  await apiRequest(`/api/petty-cash/${encodeURIComponent(id)}`, { method: 'DELETE' });
  notifyOperationsRefresh();
}

export async function createGstPaymentMaria(
  input: Omit<GstPayment, 'id' | 'ownerId'>,
): Promise<string> {
  const res = await apiRequest<{ id: string }>('/api/gst-payments', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  notifyOperationsRefresh();
  return res.id;
}

export async function updateGstPaymentMaria(
  id: string,
  input: Omit<GstPayment, 'id' | 'ownerId'>,
): Promise<void> {
  await apiRequest(`/api/gst-payments/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
  notifyOperationsRefresh();
}

export async function deleteGstPaymentMaria(id: string): Promise<void> {
  await apiRequest(`/api/gst-payments/${encodeURIComponent(id)}`, { method: 'DELETE' });
  notifyOperationsRefresh();
}

export async function createGstTdsReceiptMaria(
  input: Omit<GstTdsReceipt, 'id' | 'ownerId'>,
): Promise<string> {
  const res = await apiRequest<{ id: string }>('/api/gst-tds-receipts', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  notifyOperationsRefresh();
  return res.id;
}

export async function updateGstTdsReceiptMaria(
  id: string,
  input: Omit<GstTdsReceipt, 'id' | 'ownerId'>,
): Promise<void> {
  await apiRequest(`/api/gst-tds-receipts/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
  notifyOperationsRefresh();
}

export async function deleteGstTdsReceiptMaria(id: string): Promise<void> {
  await apiRequest(`/api/gst-tds-receipts/${encodeURIComponent(id)}`, { method: 'DELETE' });
  notifyOperationsRefresh();
}

export async function createIncomeTaxRecordMaria(
  input: Omit<IncomeTaxRecord, 'id' | 'ownerId'>,
): Promise<string> {
  const res = await apiRequest<{ id: string }>('/api/income-tax-records', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  notifyOperationsRefresh();
  return res.id;
}

export async function updateIncomeTaxRecordMaria(
  id: string,
  input: Omit<IncomeTaxRecord, 'id' | 'ownerId'>,
): Promise<void> {
  await apiRequest(`/api/income-tax-records/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
  notifyOperationsRefresh();
}

export async function deleteIncomeTaxRecordMaria(id: string): Promise<void> {
  await apiRequest(`/api/income-tax-records/${encodeURIComponent(id)}`, { method: 'DELETE' });
  notifyOperationsRefresh();
}

export async function createLabourCessRecordMaria(
  input: Omit<LabourCessRecord, 'id' | 'ownerId'>,
): Promise<string> {
  const res = await apiRequest<{ id: string }>('/api/labour-cess-records', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  notifyOperationsRefresh();
  return res.id;
}

export async function updateLabourCessRecordMaria(
  id: string,
  input: Omit<LabourCessRecord, 'id' | 'ownerId'>,
): Promise<void> {
  await apiRequest(`/api/labour-cess-records/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
  notifyOperationsRefresh();
}

export async function deleteLabourCessRecordMaria(id: string): Promise<void> {
  await apiRequest(`/api/labour-cess-records/${encodeURIComponent(id)}`, { method: 'DELETE' });
  notifyOperationsRefresh();
}

export async function createLoanMaria(input: Omit<Loan, 'id' | 'ownerId'>): Promise<string> {
  const res = await apiRequest<{ id: string }>('/api/loans', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  notifyOperationsRefresh();
  return res.id;
}

export async function updateLoanMaria(
  id: string,
  input: Omit<Loan, 'id' | 'ownerId'>,
): Promise<void> {
  await apiRequest(`/api/loans/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
  notifyOperationsRefresh();
}

export async function recordLoanPaymentMaria(
  id: string,
  loanAmount: number,
  input: {
    repayments: LoanRepaymentEntry[];
    paymentDetails: string;
  },
): Promise<void> {
  await apiRequest(`/api/loans/${encodeURIComponent(id)}/repayment`, {
    method: 'PATCH',
    body: JSON.stringify({ loanAmount, ...input }),
  });
  notifyOperationsRefresh();
}

export async function deleteLoanMaria(id: string): Promise<void> {
  await apiRequest(`/api/loans/${encodeURIComponent(id)}`, { method: 'DELETE' });
  notifyOperationsRefresh();
}

export async function createLoanExpenseMaria(
  input: Omit<LoanExpense, 'id' | 'ownerId'>,
): Promise<string> {
  const res = await apiRequest<{ id: string }>('/api/loan-expenses', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  notifyOperationsRefresh();
  return res.id;
}

export async function updateLoanExpenseMaria(
  id: string,
  input: Omit<LoanExpense, 'id' | 'ownerId'>,
): Promise<void> {
  await apiRequest(`/api/loan-expenses/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
  notifyOperationsRefresh();
}

export async function deleteLoanExpenseMaria(id: string): Promise<void> {
  await apiRequest(`/api/loan-expenses/${encodeURIComponent(id)}`, { method: 'DELETE' });
  notifyOperationsRefresh();
}

export async function createBankAccountMaria(
  input: Omit<BankAccount, 'id' | 'ownerId'>,
): Promise<string> {
  const res = await apiRequest<{ id: string }>('/api/bank-accounts', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  notifyOperationsRefresh();
  return res.id;
}

export async function updateBankAccountMaria(
  id: string,
  input: Omit<BankAccount, 'id' | 'ownerId'>,
): Promise<void> {
  await apiRequest(`/api/bank-accounts/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
  emitMariaBankPatch(id, input);
  notifyOperationsRefresh();
}

export async function deleteBankAccountMaria(id: string): Promise<void> {
  await apiRequest(`/api/bank-accounts/${encodeURIComponent(id)}`, { method: 'DELETE' });
  notifyOperationsRefresh();
}

export async function createBankTransactionMaria(
  input: Omit<BankTransaction, 'id' | 'ownerId'>,
): Promise<string> {
  const res = await apiRequest<{ id: string }>('/api/bank-transactions', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  notifyOperationsRefresh();
  return res.id;
}

export async function deleteBankTransactionMaria(id: string): Promise<void> {
  await apiRequest(`/api/bank-transactions/${encodeURIComponent(id)}`, { method: 'DELETE' });
  notifyOperationsRefresh();
}

export async function downloadDocumentFromMaria(
  docItem: Pick<FirmDocument, 'id' | 'fileName' | 'fileType'>,
): Promise<{ fileName: string; fileType: string; blob: Blob } | null> {
  const blob = await apiFetchBlob(`/api/firm-documents/${encodeURIComponent(docItem.id)}/file`);
  if (!blob) return null;
  await saveDocumentBlob(
    docItem.id,
    blob,
    docItem.fileName,
    docItem.fileType || blob.type || 'application/octet-stream',
  );
  return {
    fileName: docItem.fileName,
    fileType: docItem.fileType || blob.type || 'application/octet-stream',
    blob,
  };
}

export async function syncLocalDocumentToMaria(docId: string, blob: Blob, fileName = 'document.pdf', fileType = 'application/pdf'): Promise<number> {
  const buf = await blob.arrayBuffer();
  const dataBase64 = arrayBufferToBase64(buf);
  const res = await apiRequest<{ chunkCount: number }>(
    `/api/firm-documents/${encodeURIComponent(docId)}/file`,
    {
      method: 'POST',
      body: JSON.stringify({
        fileName,
        fileType: blob.type || fileType,
        dataBase64,
      }),
    },
  );
  notifyOperationsRefresh();
  return res.chunkCount;
}

export async function createFirmDocumentMaria(
  input: Omit<FirmDocument, 'id' | 'ownerId' | 'hasCloudFile' | 'chunkCount'>,
  file?: File | null,
): Promise<string> {
  const res = await apiRequest<{ id: string }>('/api/firm-documents', {
    method: 'POST',
    body: JSON.stringify({
      ...input,
      fileName: file ? file.name : input.fileName,
      fileType: file ? file.type || 'application/octet-stream' : input.fileType,
      fileSize: file ? file.size : input.fileSize,
      hasLocalFile: Boolean(file || input.hasLocalFile),
    }),
  });
  const docId = res.id;
  if (file) {
    await saveDocumentFile(docId, file);
    await syncLocalDocumentToMaria(docId, file, file.name, file.type || 'application/octet-stream');
  } else {
    notifyOperationsRefresh();
  }
  return docId;
}

export async function updateFirmDocumentMaria(
  id: string,
  input: Omit<FirmDocument, 'id' | 'ownerId'>,
  file?: File | null,
): Promise<void> {
  await apiRequest(`/api/firm-documents/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify({
      ...input,
      fileName: file ? file.name : input.fileName,
      fileType: file ? file.type || 'application/octet-stream' : input.fileType,
      fileSize: file ? file.size : input.fileSize,
      hasLocalFile: Boolean(file || input.hasLocalFile),
    }),
  });
  if (file) {
    await saveDocumentFile(id, file);
    await syncLocalDocumentToMaria(id, file, file.name, file.type || 'application/octet-stream');
  } else if (!input.hasCloudFile) {
    const localRec = await getDocumentFile(id);
    if (localRec) {
      await syncLocalDocumentToMaria(id, localRec.blob, localRec.fileName, localRec.fileType);
    } else {
      notifyOperationsRefresh();
    }
  } else {
    notifyOperationsRefresh();
  }
}

export async function deleteFirmDocumentMaria(id: string): Promise<void> {
  await apiRequest(`/api/firm-documents/${encodeURIComponent(id)}`, { method: 'DELETE' });
  await deleteDocumentFile(id);
  notifyOperationsRefresh();
}

export async function createInvoiceMaria(input: InvoiceInput): Promise<string> {
  const res = await apiRequest<{ id: string }>('/api/invoices', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  notifyOperationsRefresh();
  return res.id;
}

export async function updateInvoiceMaria(id: string, input: InvoiceInput): Promise<void> {
  await apiRequest(`/api/invoices/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
  notifyOperationsRefresh();
}

export async function updateInvoiceStatusMaria(
  id: string,
  status: InvoiceStatus,
  gstHold?: {
    gstHoldStatus: 'None' | 'Held' | 'Released';
    gstHoldAmount: number;
    releasedDate?: string;
    bankAccountId?: string;
    bankAccountName?: string;
  },
): Promise<void> {
  await apiRequest(`/api/invoices/${encodeURIComponent(id)}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status, ...(gstHold ?? {}) }),
  });
  notifyOperationsRefresh();
}

export async function releaseInvoiceGstMaria(
  id: string,
  input: {
    releasedDate: string;
    bankAccountId: string;
    bankAccountName: string;
    gstHoldAmount?: number;
  },
): Promise<void> {
  await apiRequest(`/api/invoices/${encodeURIComponent(id)}/release-gst`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
  notifyOperationsRefresh();
}

export async function deleteInvoiceMaria(id: string): Promise<void> {
  await apiRequest(`/api/invoices/${encodeURIComponent(id)}`, { method: 'DELETE' });
  notifyOperationsRefresh();
}

export async function createProjectBillMaria(input: ProjectBillInput): Promise<string> {
  const res = await apiRequest<{ id: string }>('/api/project-bills', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  notifyOperationsRefresh();
  return res.id;
}

export async function updateProjectBillMaria(id: string, input: ProjectBillInput): Promise<void> {
  await apiRequest(`/api/project-bills/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
  notifyOperationsRefresh();
}

export async function deleteProjectBillMaria(id: string): Promise<void> {
  await apiRequest(`/api/project-bills/${encodeURIComponent(id)}`, { method: 'DELETE' });
  notifyOperationsRefresh();
}

export async function seedSampleOperationsDataMaria(): Promise<void> {
  await apiRequest('/api/seed', { method: 'POST' });
  notifyOperationsRefresh();
}
