import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Database,
  Download,
  FileDown,
  FileJson,
  RefreshCw,
  Upload,
} from 'lucide-react';
import { IS_MARIADB_MODE } from '../lib/backendConfig';
import {
  exportDatabaseBackup,
  getBackupCounts,
  parseBackupFile,
  restoreMariaDatabaseBackup,
} from '../lib/backupService';
import type { OperationsState } from '../lib/firestoreService';
import type { BackupSummaryCounts, ErpBackupPayload, RestoreMode } from '../types/backup';

interface DatabaseViewProps {
  uid: string;
  ops: OperationsState;
}

function totalRecordCount(c: BackupSummaryCounts): number {
  return (
    c.workOrders +
    c.purchaseOrders +
    c.earnestMoney +
    c.securityDeposits +
    c.inventoryItems +
    c.labourPayments +
    c.vendors +
    c.vendorTransactions +
    c.gstPayments +
    (c.gstTdsReceipts ?? 0) +
    (c.incomeTaxRecords ?? 0) +
    (c.labourCessRecords ?? 0) +
    c.projectExpenses +
    (c.pettyCashEntries ?? 0) +
    c.loans +
    (c.bankAccounts ?? 0) +
    (c.bankTransactions ?? 0) +
    c.firmDocuments +
    c.invoices +
    (c.projectBills ?? 0)
  );
}

export function DatabaseView({ uid, ops }: DatabaseViewProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [lastExportInfo, setLastExportInfo] = useState<{
    filename: string;
    total: number;
    files: number;
  } | null>(null);

  const [selectedFileName, setSelectedFileName] = useState<string | null>(null);
  const [parsedBackup, setParsedBackup] = useState<ErpBackupPayload | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [restoreMode, setRestoreMode] = useState<RestoreMode>('merge');
  const [replaceConfirmText, setReplaceConfirmText] = useState('');
  const [restoring, setRestoring] = useState(false);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [restoreSuccess, setRestoreSuccess] = useState<{
    mode: RestoreMode;
    total: number;
    files: number;
  } | null>(null);

  const liveCounts = useMemo(
    () => [
      { label: 'Work Orders', count: ops.workOrders.length },
      { label: 'Purchase Orders', count: ops.purchaseOrders.length },
      { label: 'APDCL Invoices', count: ops.invoices.length },
      { label: 'Project Bills', count: ops.projectBills.length },
      { label: 'Vendors', count: ops.vendors.length },
      { label: 'Vendor Tx', count: ops.vendorTransactions.length },
      { label: 'Labour Entries', count: ops.labourPayments.length },
      { label: 'Project Expenses', count: ops.projectExpenses.length },
      { label: 'Daily Expenses', count: ops.pettyCashEntries.length },
      { label: 'EMD & SD', count: ops.earnestMoney.length + ops.securityDeposits.length },
      { label: 'Inventory', count: ops.inventoryItems.length },
      { label: 'Loans', count: ops.loans.length },
      { label: 'Bank Accounts', count: ops.bankAccounts.length },
      { label: 'Bank Tx / Credits', count: ops.bankTransactions.length },
      { label: 'GST Payments', count: ops.gstPayments.length },
      { label: 'GST TDS Portal Receipts', count: ops.gstTdsReceipts.length },
      { label: 'Income Tax Records', count: ops.incomeTaxRecords.length },
      { label: 'Labour Cess Records', count: ops.labourCessRecords.length },
      { label: 'Firm Documents', count: ops.firmDocuments.length },
    ],
    [ops],
  );

  const previewCounts = useMemo(
    () => (parsedBackup ? getBackupCounts(parsedBackup) : null),
    [parsedBackup],
  );

  const handleExport = async () => {
    setExportError(null);
    setLastExportInfo(null);
    setExporting(true);
    try {
      const { loading: _ignored, ...snapshot } = ops;
      const result = await exportDatabaseBackup(uid, snapshot);
      setLastExportInfo({
        filename: result.filename,
        total: totalRecordCount(result.counts),
        files: result.counts.firmDocumentFiles,
      });
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Unable to export backup.');
    } finally {
      setExporting(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    setParseError(null);
    setRestoreError(null);
    setRestoreSuccess(null);
    setParsedBackup(null);
    setSelectedFileName(null);
    setReplaceConfirmText('');

    if (!file) return;
    try {
      const parsed = await parseBackupFile(file);
      setParsedBackup(parsed);
      setSelectedFileName(file.name);
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Failed to read backup file.');
    }
  };

  const handleRestore = async () => {
    if (!parsedBackup) return;
    if (restoreMode === 'replace' && replaceConfirmText.trim().toUpperCase() !== 'RESTORE') {
      setRestoreError('Type RESTORE in the confirmation box to proceed with full replacement.');
      return;
    }

    setRestoreError(null);
    setRestoreSuccess(null);
    setRestoring(true);
    try {
      const counts = await restoreMariaDatabaseBackup(parsedBackup, restoreMode);
      setRestoreSuccess({
        mode: restoreMode,
        total: totalRecordCount(counts),
        files: counts.firmDocumentFiles,
      });
      setReplaceConfirmText('');
    } catch (err) {
      setRestoreError(err instanceof Error ? err.message : 'Unable to restore backup.');
    } finally {
      setRestoring(false);
    }
  };

  return (
    <div className="space-y-6 max-w-5xl">
      {/* Live Database Overview */}
      <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="p-2 rounded-md bg-blue-50 text-blue-700 shrink-0">
              <Database className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Active ERP Database Snapshot
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Live record counts currently stored in your workspace database.
              </p>
            </div>
          </div>
          <span className="text-xs font-medium text-slate-600 bg-slate-100 px-3 py-1 rounded-md self-start sm:self-center">
            {IS_MARIADB_MODE ? 'Engine: MariaDB' : 'Engine: Cloud Firestore'}
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 pt-1">
          {liveCounts.map((item) => (
            <div
              key={item.label}
              className="border border-slate-200 rounded-md px-3 py-2.5 bg-slate-50/70"
            >
              <div className="text-[11px] text-slate-500 truncate">{item.label}</div>
              <div className="text-base font-bold text-slate-900 font-mono tabular-nums mt-0.5">
                {item.count}
              </div>
            </div>
          ))}
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        {/* Backup / Export Card */}
        <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
          <div className="flex items-start gap-3">
            <div className="p-2 rounded-md bg-emerald-50 text-emerald-700 shrink-0">
              <Download className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900">Download Database Backup</h2>
              <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                Exports a complete, portable <code className="text-slate-700">.json</code> snapshot
                containing your workspace settings, all 13 financial &amp; operational tables, and
                all uploaded Firm Document files.
              </p>
            </div>
          </div>

          {exportError && (
            <div className="p-3 rounded-md bg-red-50 border border-red-200 text-xs text-red-700">
              {exportError}
            </div>
          )}

          {lastExportInfo && (
            <div className="p-3 rounded-md bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-start gap-2">
              <Check className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold">Backup downloaded: {lastExportInfo.filename}</div>
                <div className="mt-0.5">
                  Included {lastExportInfo.total} records and {lastExportInfo.files} document file(s).
                </div>
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={handleExport}
            disabled={exporting || ops.loading}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-black hover:bg-red-600 disabled:opacity-60 text-white text-xs font-semibold rounded-md transition-colors cursor-pointer"
          >
            {exporting ? (
              <>
                <RefreshCw className="w-4 h-4 animate-spin" />
                <span>Preparing backup file...</span>
              </>
            ) : (
              <>
                <Download className="w-4 h-4" />
                <span>Download Full Backup (.json)</span>
              </>
            )}
          </button>
        </section>

        {/* Restore / Import Card */}
        <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
          <div className="flex items-start gap-3">
            <div className="p-2 rounded-md bg-amber-50 text-amber-700 shrink-0">
              <Upload className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900">Restore Database Backup</h2>
              <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                Upload a <code className="text-slate-700">.json</code> backup file exported from
                either your VPS MariaDB server or Google AI Studio to restore records and documents.
              </p>
            </div>
          </div>

          {!IS_MARIADB_MODE && (
            <div className="p-3 rounded-md bg-slate-50 border border-slate-200 text-xs text-slate-700 leading-relaxed">
              You are viewing the cloud workspace. You can download a backup file on the left, then
              open your VPS ERP site and upload that file here to restore directly into MariaDB.
            </div>
          )}

          <div>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              onChange={handleFileChange}
              disabled={!IS_MARIADB_MODE || restoring}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={!IS_MARIADB_MODE || restoring}
              className="w-full flex items-center justify-center gap-2 px-4 py-3 border border-dashed border-slate-300 hover:border-blue-500 hover:bg-blue-50/40 disabled:opacity-50 disabled:cursor-not-allowed rounded-md text-xs font-medium text-slate-700 transition-colors cursor-pointer"
            >
              <FileJson className="w-4 h-4 text-slate-500" />
              <span>
                {selectedFileName ? `Selected: ${selectedFileName}` : 'Choose Backup File (.json)'}
              </span>
            </button>
          </div>

          {parseError && (
            <div className="p-3 rounded-md bg-red-50 border border-red-200 text-xs text-red-700">
              {parseError}
            </div>
          )}

          {parsedBackup && previewCounts && (
            <div className="space-y-4">
              <div className="p-3.5 rounded-md bg-slate-50 border border-slate-200 space-y-2 text-xs">
                <div className="font-semibold text-slate-900">Backup Preview</div>
                <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-slate-600">
                  <div>
                    Source:{' '}
                    <span className="font-medium text-slate-900">
                      {parsedBackup.sourceBackend === 'mariadb' ? 'MariaDB' : 'Cloud Firestore'}
                    </span>
                  </div>
                  <div>
                    Records:{' '}
                    <span className="font-medium text-slate-900 font-mono tabular-nums">
                      {totalRecordCount(previewCounts)}
                    </span>
                  </div>
                  <div>
                    Company:{' '}
                    <span className="font-medium text-slate-900 truncate">
                      {parsedBackup.workspace?.companyName || 'Not set'}
                    </span>
                  </div>
                  <div>
                    Doc Files:{' '}
                    <span className="font-medium text-slate-900 font-mono tabular-nums">
                      {previewCounts.firmDocumentFiles}
                    </span>
                  </div>
                  <div className="col-span-2">
                    Exported:{' '}
                    <span className="font-medium text-slate-900">
                      {new Date(parsedBackup.exportedAt).toLocaleString()}
                    </span>
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <div className="text-xs font-medium text-slate-700">Restore Mode</div>
                <label className="flex items-start gap-2.5 p-3 border border-slate-200 rounded-md cursor-pointer hover:bg-slate-50">
                  <input
                    type="radio"
                    name="restoreMode"
                    value="merge"
                    checked={restoreMode === 'merge'}
                    onChange={() => {
                      setRestoreMode('merge');
                      setRestoreError(null);
                    }}
                    className="mt-0.5"
                  />
                  <div className="text-xs">
                    <div className="font-semibold text-slate-900">
                      Merge with existing data (Recommended)
                    </div>
                    <div className="text-slate-500 mt-0.5">
                      Adds missing records and updates matching IDs while keeping other records on
                      your VPS untouched.
                    </div>
                  </div>
                </label>

                <label className="flex items-start gap-2.5 p-3 border border-slate-200 rounded-md cursor-pointer hover:bg-slate-50">
                  <input
                    type="radio"
                    name="restoreMode"
                    value="replace"
                    checked={restoreMode === 'replace'}
                    onChange={() => {
                      setRestoreMode('replace');
                      setRestoreError(null);
                    }}
                    className="mt-0.5"
                  />
                  <div className="text-xs">
                    <div className="font-semibold text-red-700">
                      Replace all data (Full Restore)
                    </div>
                    <div className="text-slate-500 mt-0.5">
                      Clears current ERP data and restores the exact backup snapshot. Your login
                      account and password stay intact.
                    </div>
                  </div>
                </label>
              </div>

              {restoreMode === 'replace' && (
                <div className="p-3 rounded-md bg-red-50 border border-red-200 space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-red-800">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>Type RESTORE to confirm full replacement</span>
                  </div>
                  <input
                    type="text"
                    value={replaceConfirmText}
                    onChange={(e) => setReplaceConfirmText(e.target.value)}
                    placeholder="RESTORE"
                    className="w-full px-3 py-1.5 text-xs bg-white border border-red-300 rounded-md"
                  />
                </div>
              )}

              {restoreError && (
                <div className="p-3 rounded-md bg-red-50 border border-red-200 text-xs text-red-700">
                  {restoreError}
                </div>
              )}

              {restoreSuccess && (
                <div className="p-3 rounded-md bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-start gap-2">
                  <Check className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-semibold">
                      Database restore completed ({restoreSuccess.mode === 'replace' ? 'Full Replace' : 'Merge'})
                    </div>
                    <div className="mt-0.5">
                      Restored {restoreSuccess.total} records and {restoreSuccess.files} document
                      file(s).
                    </div>
                  </div>
                </div>
              )}

              <button
                type="button"
                onClick={handleRestore}
                disabled={
                  !IS_MARIADB_MODE ||
                  restoring ||
                  (restoreMode === 'replace' &&
                    replaceConfirmText.trim().toUpperCase() !== 'RESTORE')
                }
                className={`w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 disabled:opacity-50 text-white text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                  restoreMode === 'replace'
                    ? 'bg-red-700 hover:bg-red-600'
                    : 'bg-slate-900 hover:bg-slate-800'
                }`}
              >
                {restoring ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    <span>Restoring MariaDB...</span>
                  </>
                ) : (
                  <>
                    <Upload className="w-4 h-4" />
                    <span>
                      {restoreMode === 'replace'
                        ? 'Replace Database with Backup'
                        : 'Merge Backup into MariaDB'}
                    </span>
                  </>
                )}
              </button>
            </div>
          )}
        </section>
      </div>

      {/* VPS Migration Guide PDF */}
      <section className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <h3 className="text-sm font-semibold text-slate-900">
            VPS-to-VPS Complete Migration Guide (PDF)
          </h3>
          <p className="text-xs text-slate-500">
            Step-by-step runbook covering full package transfer, 19-table MariaDB dump with binary
            documents, Firebase sync &amp; operator preservation, .env setup, PM2, Nginx (75M upload
            limit), Let&apos;s Encrypt SSL, backups, and troubleshooting.
          </p>
        </div>
        <button
          type="button"
          onClick={async () => {
            const res = await fetch('/Shiv-Enterprise-ERP-VPS-Migration-Guide.pdf');
            if (!res.ok) return;
            const blob = await res.blob();
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = 'Shiv-Enterprise-ERP-VPS-Migration-Guide.pdf';
            document.body.appendChild(a);
            a.click();
            a.remove();
            URL.revokeObjectURL(url);
          }}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <FileDown className="w-4 h-4" />
          <span>Download Guide PDF</span>
        </button>
      </section>
    </div>
  );
}
