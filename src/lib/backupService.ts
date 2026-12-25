import { IS_MARIADB_MODE } from './backendConfig';
import { getDocumentFile } from './documentStorage';
import { downloadDocumentFromCloud, type OperationsState } from './firestoreService';
import { apiRequest, notifyOperationsRefresh } from './mariadbClient';
import type {
  BackupSummaryCounts,
  ErpBackupPayload,
  FirmDocumentBackupFile,
  RestoreMode,
} from '../types/backup';

const MAX_UPLOAD_BYTES = 70 * 1024 * 1024; // 70 MB

async function blobToBase64(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const SLICE = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += SLICE) {
    const sub = bytes.subarray(i, Math.min(i + SLICE, bytes.length));
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
}

export function getBackupCounts(backup: ErpBackupPayload): BackupSummaryCounts {
  return {
    workOrders: Array.isArray(backup.workOrders) ? backup.workOrders.length : 0,
    purchaseOrders: Array.isArray(backup.purchaseOrders) ? backup.purchaseOrders.length : 0,
    earnestMoney: Array.isArray(backup.earnestMoney) ? backup.earnestMoney.length : 0,
    securityDeposits: Array.isArray(backup.securityDeposits) ? backup.securityDeposits.length : 0,
    inventoryItems: Array.isArray(backup.inventoryItems) ? backup.inventoryItems.length : 0,
    labourPayments: Array.isArray(backup.labourPayments) ? backup.labourPayments.length : 0,
    vendors: Array.isArray(backup.vendors) ? backup.vendors.length : 0,
    vendorTransactions: Array.isArray(backup.vendorTransactions)
      ? backup.vendorTransactions.length
      : 0,
    gstPayments: Array.isArray(backup.gstPayments) ? backup.gstPayments.length : 0,
    gstTdsReceipts: Array.isArray(backup.gstTdsReceipts)
      ? backup.gstTdsReceipts.length
      : 0,
    incomeTaxRecords: Array.isArray(backup.incomeTaxRecords)
      ? backup.incomeTaxRecords.length
      : 0,
    labourCessRecords: Array.isArray(backup.labourCessRecords)
      ? backup.labourCessRecords.length
      : 0,
    projectExpenses: Array.isArray(backup.projectExpenses) ? backup.projectExpenses.length : 0,
    pettyCashEntries: Array.isArray(backup.pettyCashEntries) ? backup.pettyCashEntries.length : 0,
    loans: Array.isArray(backup.loans) ? backup.loans.length : 0,
    loanExpenses: Array.isArray(backup.loanExpenses) ? backup.loanExpenses.length : 0,
    bankAccounts: Array.isArray(backup.bankAccounts) ? backup.bankAccounts.length : 0,
    bankTransactions: Array.isArray(backup.bankTransactions) ? backup.bankTransactions.length : 0,
    firmDocuments: Array.isArray(backup.firmDocuments) ? backup.firmDocuments.length : 0,
    invoices: Array.isArray(backup.invoices) ? backup.invoices.length : 0,
    projectBills: Array.isArray(backup.projectBills) ? backup.projectBills.length : 0,
    firmDocumentFiles: Array.isArray(backup.firmDocumentFiles)
      ? backup.firmDocumentFiles.length
      : 0,
  };
}

function triggerJsonDownload(payload: ErpBackupPayload): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
  const filename = `shiv-erp-backup-${stamp}.json`;

  const json = JSON.stringify(payload, null, 2);
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return filename;
}

export async function exportDatabaseBackup(
  uid: string,
  opsSnapshot: Omit<OperationsState, 'loading'>,
): Promise<{ filename: string; counts: BackupSummaryCounts }> {
  if (IS_MARIADB_MODE) {
    const payload = await apiRequest<ErpBackupPayload>('/api/backup/export');
    const filename = triggerJsonDownload(payload);
    return { filename, counts: getBackupCounts(payload) };
  }

  // Firebase mode (e.g. Google AI Studio): export full portable backup including Firm Document files
  const firmDocumentFiles: FirmDocumentBackupFile[] = [];
  for (const docItem of opsSnapshot.firmDocuments) {
    let fileResult = await getDocumentFile(docItem.id);
    if (!fileResult && (docItem.hasCloudFile || docItem.chunkCount > 0)) {
      fileResult = await downloadDocumentFromCloud(uid, docItem);
    }
    if (fileResult && fileResult.blob.size > 0) {
      const base64Data = await blobToBase64(fileResult.blob);
      firmDocumentFiles.push({
        docId: docItem.id,
        fileName: fileResult.fileName || docItem.fileName || 'document.bin',
        fileType: fileResult.fileType || docItem.fileType || 'application/octet-stream',
        fileSize: fileResult.blob.size,
        base64Data,
      });
    }
  }
  for (const emdItem of opsSnapshot.earnestMoney) {
    if (!emdItem.fileName && !emdItem.hasCloudFile && !(emdItem.chunkCount && emdItem.chunkCount > 0)) {
      continue;
    }
    let fileResult = await getDocumentFile(emdItem.id);
    if (!fileResult && (emdItem.hasCloudFile || (emdItem.chunkCount && emdItem.chunkCount > 0))) {
      fileResult = await downloadDocumentFromCloud(
        uid,
        {
          id: emdItem.id,
          fileName: emdItem.fileName || 'emd-copy.pdf',
          fileType: emdItem.fileType || 'application/pdf',
        },
        'earnestMoney',
      );
    }
    if (fileResult && fileResult.blob.size > 0) {
      const base64Data = await blobToBase64(fileResult.blob);
      firmDocumentFiles.push({
        docId: emdItem.id,
        fileName: fileResult.fileName || emdItem.fileName || 'emd-copy.pdf',
        fileType: fileResult.fileType || emdItem.fileType || 'application/pdf',
        fileSize: fileResult.blob.size,
        base64Data,
      });
    }
  }
  for (const woItem of opsSnapshot.workOrders) {
    if (!woItem.fileName && !woItem.hasCloudFile && !(woItem.chunkCount && woItem.chunkCount > 0)) {
      continue;
    }
    let fileResult = await getDocumentFile(woItem.id);
    if (!fileResult && (woItem.hasCloudFile || (woItem.chunkCount && woItem.chunkCount > 0))) {
      fileResult = await downloadDocumentFromCloud(
        uid,
        {
          id: woItem.id,
          fileName: woItem.fileName || 'work-order.pdf',
          fileType: woItem.fileType || 'application/pdf',
        },
        'workOrders',
      );
    }
    if (fileResult && fileResult.blob.size > 0) {
      const base64Data = await blobToBase64(fileResult.blob);
      firmDocumentFiles.push({
        docId: woItem.id,
        fileName: fileResult.fileName || woItem.fileName || 'work-order.pdf',
        fileType: fileResult.fileType || woItem.fileType || 'application/pdf',
        fileSize: fileResult.blob.size,
        base64Data,
      });
    }
  }

  const payload: ErpBackupPayload = {
    format: 'shiv-erp-backup',
    version: 1,
    exportedAt: new Date().toISOString(),
    sourceBackend: 'firebase',
    workspace: opsSnapshot.workspace,
    workOrders: opsSnapshot.workOrders,
    purchaseOrders: opsSnapshot.purchaseOrders,
    earnestMoney: opsSnapshot.earnestMoney,
    securityDeposits: opsSnapshot.securityDeposits,
    inventoryItems: opsSnapshot.inventoryItems,
    labourPayments: opsSnapshot.labourPayments,
    vendors: opsSnapshot.vendors,
    vendorTransactions: opsSnapshot.vendorTransactions,
    gstPayments: opsSnapshot.gstPayments,
    gstTdsReceipts: opsSnapshot.gstTdsReceipts,
    incomeTaxRecords: opsSnapshot.incomeTaxRecords,
    labourCessRecords: opsSnapshot.labourCessRecords,
    projectExpenses: opsSnapshot.projectExpenses,
    pettyCashEntries: opsSnapshot.pettyCashEntries,
    loans: opsSnapshot.loans,
    loanExpenses: opsSnapshot.loanExpenses,
    bankAccounts: opsSnapshot.bankAccounts,
    bankTransactions: opsSnapshot.bankTransactions,
    firmDocuments: opsSnapshot.firmDocuments,
    invoices: opsSnapshot.invoices,
    projectBills: opsSnapshot.projectBills,
    firmDocumentFiles,
  };

  const filename = triggerJsonDownload(payload);
  return { filename, counts: getBackupCounts(payload) };
}

export async function parseBackupFile(file: File): Promise<ErpBackupPayload> {
  if (!file.name.toLowerCase().endsWith('.json')) {
    throw new Error('Please select a .json backup file exported from Shiv Enterprise ERP.');
  }
  if (file.size === 0) {
    throw new Error('Selected backup file is empty.');
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new Error('Backup file exceeds the 70 MB upload limit.');
  }

  const text = await file.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('Invalid JSON file. Please choose an unmodified ERP backup file.');
  }

  if (
    !parsed ||
    typeof parsed !== 'object' ||
    (parsed as { format?: unknown }).format !== 'shiv-erp-backup' ||
    Number((parsed as { version?: unknown }).version) !== 1
  ) {
    throw new Error(
      'Unrecognized backup format. Please select a valid Shiv Enterprise ERP (.json) backup.',
    );
  }

  return parsed as ErpBackupPayload;
}

export async function restoreMariaDatabaseBackup(
  backup: ErpBackupPayload,
  mode: RestoreMode,
): Promise<BackupSummaryCounts> {
  if (!IS_MARIADB_MODE) {
    throw new Error(
      'Database restore writes directly to MariaDB on your VPS. Open your VPS site to restore a backup into MariaDB.',
    );
  }

  const res = await apiRequest<{
    ok: boolean;
    mode: RestoreMode;
    counts: BackupSummaryCounts;
  }>('/api/backup/restore', {
    method: 'POST',
    body: JSON.stringify({ mode, backup }),
  });

  notifyOperationsRefresh();
  return res.counts;
}
