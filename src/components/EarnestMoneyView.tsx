import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownLeft,
  Download,
  Eye,
  FileDown,
  FileSpreadsheet,
  FileText,
  Lock,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  attachEarnestMoneyFile,
  createEarnestMoney,
  deleteEarnestMoney,
  downloadEarnestMoneyFile,
  recordEarnestWithdrawal,
} from '../lib/firestoreService';
import { exportEarnestMoneyExcel } from '../lib/excelExport';
import { formatCurrency, todayIsoDate } from '../lib/format';
import { exportEarnestMoneyPdf } from '../lib/pdfExport';
import { BLUEPRINT_LIMITS } from '../lib/validation';
import type { WorkspaceMember } from '../types/domain';
import type {
  CurrencyCode,
  EarnestMoney,
  EarnestMoneyStatus,
  WorkOrder,
  WorkspaceProfile,
} from '../types/domain';
import { Modal } from './Modal';
import {
  AssignOperatorsModal,
  OperatorBadges,
  OperatorMultiSelect,
  type AssignOperatorsTarget,
} from './OperatorMultiSelect';

interface EarnestMoneyViewProps {
  uid: string;
  workspace: WorkspaceProfile | null;
  workOrders: WorkOrder[];
  earnestMoney: EarnestMoney[];
  operators?: WorkspaceMember[];
  operatorsLoading?: boolean;
  readOnly?: boolean;
}

const PRESET_EMD_WORK_ORDERS = ['APDCL', 'GMC', 'PWD', 'Other'] as const;
const PRESET_EMD_PREFIX = '__PRESET__:';
const MAX_PDF_BYTES = BLUEPRINT_LIMITS.FirmDocument.maxFileBytes;

function isPdfFile(file: File): boolean {
  return file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
}

function formatFileSize(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function EarnestMoneyView({
  uid,
  workspace,
  workOrders,
  earnestMoney,
  operators = [],
  operatorsLoading = false,
  readOnly = false,
}: EarnestMoneyViewProps) {
  const currency: CurrencyCode = workspace?.currencyCode ?? 'INR';
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [assignTarget, setAssignTarget] = useState<AssignOperatorsTarget | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState({
    workOrderId: '',
    instrumentNo: '',
    depositedAmount: '',
    interestRate: '',
    depositDate: todayIsoDate(),
    withdrawnAmount: '0',
    withdrawalDate: '',
    remarks: '',
    operatorIds: [] as string[],
    operatorNames: [] as string[],
  });
  const [selectedPdf, setSelectedPdf] = useState<File | null>(null);
  const pdfInputRef = useRef<HTMLInputElement | null>(null);
  const rowPdfInputRef = useRef<HTMLInputElement | null>(null);
  const pendingAttachIdRef = useRef<string | null>(null);

  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [attachingId, setAttachingId] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const [previewEntry, setPreviewEntry] = useState<EarnestMoney | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewMissing, setPreviewMissing] = useState(false);

  const [withdrawEntry, setWithdrawEntry] = useState<EarnestMoney | null>(null);
  const [withdrawForm, setWithdrawForm] = useState({
    withdrawnAmount: '',
    withdrawalDate: todayIsoDate(),
    status: 'Withdrawn' as EarnestMoneyStatus,
    remarks: '',
  });

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return earnestMoney
      .filter((e) => {
        if (statusFilter !== 'ALL' && e.status !== statusFilter) return false;
        if (!q) return true;
        return (
          e.workOrderNo.toLowerCase().includes(q) ||
          e.instrumentNo.toLowerCase().includes(q) ||
          e.remarks.toLowerCase().includes(q) ||
          (e.fileName ?? '').toLowerCase().includes(q) ||
          (e.operatorNames ?? []).some((n) => n.toLowerCase().includes(q))
        );
      })
      .sort((a, b) => b.depositDate.localeCompare(a.depositDate));
  }, [earnestMoney, search, statusFilter]);

  const totals = useMemo(() => {
    const deposited = filtered.reduce((s, e) => s + e.depositedAmount, 0);
    const withdrawn = filtered.reduce((s, e) => s + e.withdrawnAmount, 0);
    return { deposited, withdrawn, held: deposited - withdrawn };
  }, [filtered]);

  const openCreateModal = () => {
    setCreateForm({
      workOrderId: workOrders[0]?.id ?? `${PRESET_EMD_PREFIX}${PRESET_EMD_WORK_ORDERS[0]}`,
      instrumentNo: `EMD-${new Date().getFullYear()}-${String(earnestMoney.length + 101)}`,
      depositedAmount: '',
      interestRate: '',
      depositDate: todayIsoDate(),
      withdrawnAmount: '0',
      withdrawalDate: '',
      remarks: '',
      operatorIds: [],
      operatorNames: [],
    });
    setSelectedPdf(null);
    if (pdfInputRef.current) {
      pdfInputRef.current.value = '';
    }
    setFormError(null);
    setCreateOpen(true);
  };

  const handleCreatePdfChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    if (!file) {
      setSelectedPdf(null);
      return;
    }
    if (!isPdfFile(file)) {
      setFormError('EMD Copy must be a PDF file (.pdf).');
      e.target.value = '';
      setSelectedPdf(null);
      return;
    }
    if (file.size > MAX_PDF_BYTES) {
      setFormError('EMD Copy PDF size must be 25 MB or less.');
      e.target.value = '';
      setSelectedPdf(null);
      return;
    }
    setFormError(null);
    setSelectedPdf(file);
  };

  const clearSelectedPdf = () => {
    setSelectedPdf(null);
    if (pdfInputRef.current) {
      pdfInputRef.current.value = '';
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const isPreset = createForm.workOrderId.startsWith(PRESET_EMD_PREFIX);
    const presetLabel = isPreset
      ? createForm.workOrderId.slice(PRESET_EMD_PREFIX.length)
      : '';
    const isValidPreset =
      isPreset && (PRESET_EMD_WORK_ORDERS as readonly string[]).includes(presetLabel);
    const wo = isPreset ? undefined : workOrders.find((w) => w.id === createForm.workOrderId);
    if (!isValidPreset && !wo) {
      setFormError('Please select a Work Order or choose APDCL, GMC, PWD, or Other.');
      return;
    }
    const dep = Number(createForm.depositedAmount || 0);
    const interestRate = createForm.interestRate.trim()
      ? Number(createForm.interestRate)
      : 0;
    if (!Number.isFinite(interestRate) || interestRate < 0 || interestRate > 100) {
      setFormError('Interest Rate must be between 0% and 100%.');
      return;
    }
    const wth = Number(createForm.withdrawnAmount || 0);
    if (wth > dep) {
      setFormError('Withdrawn amount cannot exceed deposited amount.');
      return;
    }
    if (wth > 0 && !createForm.withdrawalDate) {
      setFormError('Please enter a Withdrawal Date for the withdrawn amount.');
      return;
    }

    const derivedStatus: EarnestMoneyStatus =
      wth === 0 ? 'Held' : wth >= dep ? 'Withdrawn' : 'Partially Withdrawn';

    setSaving(true);
    try {
      await createEarnestMoney(
        uid,
        {
          workOrderId: isValidPreset ? '' : wo!.id,
          workOrderNo: isValidPreset ? presetLabel : wo!.workOrderNo,
          instrumentNo: createForm.instrumentNo,
          depositedAmount: dep,
          interestRate: Math.round(interestRate * 100) / 100,
          depositDate: createForm.depositDate,
          withdrawnAmount: wth,
          withdrawalDate: createForm.withdrawalDate,
          status: derivedStatus,
          remarks: createForm.remarks,
          operatorIds: createForm.operatorIds,
          operatorNames: createForm.operatorNames,
        },
        selectedPdf,
      );
      setCreateOpen(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to create EMD record.');
    } finally {
      setSaving(false);
    }
  };

  const triggerRowPdfUpload = (entryId: string) => {
    setActionNotice(null);
    pendingAttachIdRef.current = entryId;
    if (rowPdfInputRef.current) {
      rowPdfInputRef.current.value = '';
      rowPdfInputRef.current.click();
    }
  };

  const handleRowPdfChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    const entryId = pendingAttachIdRef.current;
    pendingAttachIdRef.current = null;
    e.target.value = '';
    if (!file || !entryId) return;

    if (!isPdfFile(file)) {
      setActionNotice('EMD Copy must be a PDF file (.pdf).');
      return;
    }
    if (file.size > MAX_PDF_BYTES) {
      setActionNotice('EMD Copy PDF size must be 25 MB or less.');
      return;
    }

    setAttachingId(entryId);
    try {
      await attachEarnestMoneyFile(uid, entryId, file);
    } catch (err) {
      setActionNotice(err instanceof Error ? err.message : 'Failed to upload EMD Copy PDF.');
    } finally {
      setAttachingId(null);
    }
  };

  const handlePreview = async (entry: EarnestMoney) => {
    setActionNotice(null);
    setPreviewError(null);
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      setPreviewUrl(null);
    }
    setPreviewEntry(entry);
    setPreviewMissing(false);
    try {
      const fileRec = await downloadEarnestMoneyFile(uid, entry);
      if (!fileRec) {
        setPreviewMissing(true);
        return;
      }
      setPreviewUrl(URL.createObjectURL(fileRec.blob));
    } catch (err) {
      setPreviewError(
        err instanceof Error ? err.message : 'Unable to load EMD Copy PDF from storage.',
      );
      setPreviewMissing(true);
    }
  };

  const handleDownload = async (entry: EarnestMoney) => {
    setActionNotice(null);
    setDownloadingId(entry.id);
    try {
      const fileRec = await downloadEarnestMoneyFile(uid, entry);
      if (!fileRec) {
        setActionNotice(
          `EMD Copy PDF for "${entry.instrumentNo}" was not found. Use Upload / Replace PDF to attach it.`,
        );
        return;
      }
      const url = URL.createObjectURL(fileRec.blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileRec.fileName || entry.fileName || `${entry.instrumentNo}-emd.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setActionNotice('Unable to retrieve EMD Copy PDF from storage. Please try again.');
    } finally {
      setDownloadingId(null);
    }
  };

  const closePreview = () => {
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      setPreviewUrl(null);
    }
    setPreviewEntry(null);
    setPreviewMissing(false);
    setPreviewError(null);
  };

  const openWithdrawModal = (entry: EarnestMoney) => {
    setWithdrawEntry(entry);
    setWithdrawForm({
      withdrawnAmount: String(entry.depositedAmount),
      withdrawalDate: todayIsoDate(),
      status: 'Withdrawn',
      remarks: entry.remarks,
    });
    setFormError(null);
  };

  const handleWithdrawSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!withdrawEntry) return;
    setFormError(null);
    const amt = Number(withdrawForm.withdrawnAmount || 0);
    if (amt > withdrawEntry.depositedAmount) {
      setFormError('Total withdrawn amount cannot exceed deposited amount.');
      return;
    }
    if (!withdrawForm.withdrawalDate) {
      setFormError('Withdrawal date is required.');
      return;
    }
    const nextStatus: EarnestMoneyStatus =
      withdrawForm.status === 'Forfeited'
        ? 'Forfeited'
        : amt >= withdrawEntry.depositedAmount
        ? 'Withdrawn'
        : amt > 0
        ? 'Partially Withdrawn'
        : 'Held';

    setSaving(true);
    try {
      await recordEarnestWithdrawal(withdrawEntry.id, {
        withdrawnAmount: amt,
        withdrawalDate: withdrawForm.withdrawalDate,
        status: nextStatus,
        remarks: withdrawForm.remarks,
      });
      setWithdrawEntry(null);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to record EMD withdrawal.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <input
        ref={rowPdfInputRef}
        type="file"
        accept=".pdf,application/pdf"
        onChange={handleRowPdfChange}
        className="hidden"
      />

      {/* Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Total EMD Deposited</div>
          <div className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">
            {formatCurrency(totals.deposited, currency)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Total EMD Withdrawn</div>
          <div className="text-xl font-bold font-mono tabular-nums text-emerald-700 mt-1">
            {formatCurrency(totals.withdrawn, currency)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Remaining EMD Held</div>
          <div className="text-xl font-bold font-mono tabular-nums text-blue-700 mt-1">
            {formatCurrency(totals.held, currency)}
          </div>
        </div>
      </div>

      {actionNotice && (
        <div className="p-3 bg-amber-50 border border-amber-200 rounded-md text-xs text-amber-800 flex items-center justify-between gap-3">
          <span>{actionNotice}</span>
          <button
            type="button"
            onClick={() => setActionNotice(null)}
            className="text-xs font-semibold underline cursor-pointer shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Toolbar */}
      <div className="bg-white border border-slate-200 rounded-lg p-3.5 sm:p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 sm:gap-4 min-w-0">
        <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2.5 sm:gap-3 w-full lg:w-auto min-w-0">
          <div className="relative w-full sm:w-64 min-w-0">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search Work Order No, BG/DD No..."
              className="w-full pl-9 pr-3 py-2 sm:py-1.5 text-sm border border-slate-200 rounded-md min-w-0"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filter EMD status"
            className="w-full sm:w-auto min-w-0 px-3 py-2 sm:py-1.5 text-sm border border-slate-200 rounded-md bg-white text-slate-700"
          >
            <option value="ALL">All Status</option>
            {BLUEPRINT_LIMITS.EarnestMoney.statuses.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2 sm:gap-2.5 w-full lg:w-auto lg:shrink-0">
          <button
            type="button"
            onClick={() => exportEarnestMoneyExcel(workspace, filtered)}
            disabled={filtered.length === 0}
            className="flex-1 sm:flex-initial justify-center inline-flex items-center gap-1.5 px-3 py-2 border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 text-slate-700 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
            <span>Export Excel</span>
          </button>
          <button
            type="button"
            onClick={() => exportEarnestMoneyPdf(workspace, filtered)}
            disabled={filtered.length === 0}
            className="flex-1 sm:flex-initial justify-center inline-flex items-center gap-1.5 px-3 py-2 border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 text-slate-700 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap"
          >
            <FileDown className="w-3.5 h-3.5" />
            <span>Export PDF</span>
          </button>
          {!readOnly && (
            <button
              type="button"
              onClick={openCreateModal}
              className="w-full sm:w-auto justify-center inline-flex items-center gap-1.5 px-3.5 py-2 bg-black hover:bg-red-600 text-white text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Record EMD</span>
            </button>
          )}
        </div>
      </div>

      {/* Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                <th className="py-3 px-4 whitespace-nowrap">Work Order No</th>
                <th className="py-3 px-4 whitespace-nowrap">Instrument / Ref</th>
                <th className="py-3 px-4 whitespace-nowrap">Deposit Date</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Deposited</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Interest Rate</th>
                <th className="py-3 px-4 whitespace-nowrap">Withdrawal Date</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Withdrawn</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Balance Held</th>
                <th className="py-3 px-4 whitespace-nowrap">Status</th>
                <th className="py-3 px-4 whitespace-nowrap">EMD Copy (PDF)</th>
                {!readOnly && <th className="py-3 px-4 text-right whitespace-nowrap">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={readOnly ? 10 : 11} className="py-10 px-4 text-left sm:text-center text-slate-500">
                    No earnest money entries recorded yet.
                  </td>
                </tr>
              ) : (
                filtered.map((entry) => {
                  const balance = entry.depositedAmount - entry.withdrawnAmount;
                  const isTerminal = entry.status === 'Withdrawn' || entry.status === 'Forfeited';
                  const hasPdf = Boolean(entry.hasCloudFile || entry.fileName);
                  const isAttaching = attachingId === entry.id;
                  return (
                    <tr key={entry.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3 px-4 font-mono text-xs font-semibold text-blue-700 whitespace-nowrap">
                        {entry.workOrderNo}
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-mono text-xs font-medium text-slate-900">
                          {entry.instrumentNo}
                        </div>
                        {entry.remarks && (
                          <div className="text-xs text-slate-500 max-w-xs truncate">{entry.remarks}</div>
                        )}
                        <div className="mt-1">
                          <OperatorBadges
                            names={entry.operatorNames}
                            canEdit={!readOnly}
                            onClick={() =>
                              setAssignTarget({
                                collection: 'earnest-money',
                                id: entry.id,
                                label: entry.instrumentNo || entry.workOrderNo,
                                operatorIds: entry.operatorIds,
                                operatorNames: entry.operatorNames,
                              })
                            }
                          />
                        </div>
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                        {entry.depositDate}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                        {formatCurrency(entry.depositedAmount, currency)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs tabular-nums text-slate-700 whitespace-nowrap">
                        {entry.interestRate && entry.interestRate > 0
                          ? `${entry.interestRate}%`
                          : '—'}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                        {entry.withdrawalDate || '—'}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700 font-medium whitespace-nowrap">
                        {formatCurrency(entry.withdrawnAmount, currency)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                        {formatCurrency(balance, currency)}
                      </td>
                      <td className="py-3 px-4 text-xs whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 font-medium ${
                            entry.status === 'Withdrawn'
                              ? 'text-emerald-700'
                              : entry.status === 'Partially Withdrawn'
                              ? 'text-blue-700'
                              : entry.status === 'Held'
                              ? 'text-amber-700'
                              : 'text-red-700'
                          }`}
                        >
                          {isTerminal && <Lock className="w-3 h-3" />}
                          {entry.status}
                        </span>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        {hasPdf ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => void handlePreview(entry)}
                              className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-blue-700 hover:bg-blue-50 rounded transition-colors cursor-pointer"
                              title={entry.fileName || 'View EMD Copy PDF'}
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span className="max-w-[110px] truncate">
                                {entry.fileName || 'View PDF'}
                              </span>
                            </button>
                            <button
                              type="button"
                              disabled={downloadingId === entry.id}
                              onClick={() => void handleDownload(entry)}
                              className="p-1 text-slate-500 hover:text-slate-900 hover:bg-slate-100 disabled:opacity-40 rounded cursor-pointer"
                              title="Download EMD Copy PDF"
                            >
                              <Download className="w-3.5 h-3.5" />
                            </button>
                            {!readOnly && (
                              <button
                                type="button"
                                disabled={isAttaching}
                                onClick={() => triggerRowPdfUpload(entry.id)}
                                className="p-1 text-slate-500 hover:text-slate-900 hover:bg-slate-100 disabled:opacity-40 rounded cursor-pointer"
                                title="Replace EMD Copy PDF"
                              >
                                <Upload className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        ) : !readOnly ? (
                          <button
                            type="button"
                            disabled={isAttaching}
                            onClick={() => triggerRowPdfUpload(entry.id)}
                            className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 disabled:opacity-40 border border-slate-200 rounded transition-colors cursor-pointer"
                          >
                            <Upload className="w-3 h-3" />
                            <span>{isAttaching ? 'Uploading...' : 'Upload PDF'}</span>
                          </button>
                        ) : (
                          <span className="text-xs text-slate-400">—</span>
                        )}
                      </td>
                      {!readOnly && (
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            {!isTerminal && (
                              <button
                                type="button"
                                onClick={() => openWithdrawModal(entry)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-blue-700 hover:bg-blue-50 rounded transition-colors cursor-pointer"
                              >
                                <ArrowDownLeft className="w-3.5 h-3.5" />
                                <span>Withdraw</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => deleteEarnestMoney(entry.id, uid)}
                              className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded transition-colors cursor-pointer"
                              title="Delete EMD entry"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create EMD Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Record Earnest Money (EMD)"
        subtitle="Log earnest money deposited or withdrawn against a Work Order No."
      >
        <form onSubmit={handleCreate} className="space-y-4">
          {formError && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
              {formError}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Work Order *</label>
              <select
                required
                value={createForm.workOrderId}
                onChange={(e) => setCreateForm({ ...createForm, workOrderId: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                {PRESET_EMD_WORK_ORDERS.map((name) => (
                  <option key={name} value={`${PRESET_EMD_PREFIX}${name}`}>
                    {name}
                  </option>
                ))}
                {workOrders.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.workOrderNo}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Interest Rate (%)
              </label>
              <div className="relative">
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="0.01"
                  value={createForm.interestRate}
                  onChange={(e) => setCreateForm({ ...createForm, interestRate: e.target.value })}
                  placeholder="0.00"
                  className="w-full pl-3 pr-8 py-2 text-sm font-mono border border-slate-300 rounded-md"
                />
                <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-slate-500">
                  %
                </span>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Instrument / BG / DD No *</label>
              <input
                type="text"
                required
                maxLength={BLUEPRINT_LIMITS.EarnestMoney.instrumentNo.maxLength}
                value={createForm.instrumentNo}
                onChange={(e) => setCreateForm({ ...createForm, instrumentNo: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Deposit Date *</label>
              <input
                type="date"
                required
                value={createForm.depositDate}
                onChange={(e) => setCreateForm({ ...createForm, depositDate: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Deposited Amount *</label>
              <input
                type="number"
                min="0"
                step="0.01"
                required
                value={createForm.depositedAmount}
                onChange={(e) => setCreateForm({ ...createForm, depositedAmount: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Withdrawn Amount</label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={createForm.withdrawnAmount}
                onChange={(e) => setCreateForm({ ...createForm, withdrawnAmount: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Withdrawal Date</label>
              <input
                type="date"
                value={createForm.withdrawalDate}
                onChange={(e) => setCreateForm({ ...createForm, withdrawalDate: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              EMD Copy (PDF)
            </label>
            <div className="border border-dashed border-slate-300 rounded-md p-3 bg-slate-50">
              <input
                ref={pdfInputRef}
                type="file"
                accept=".pdf,application/pdf"
                onChange={handleCreatePdfChange}
                className="block w-full text-xs text-slate-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border-0 file:text-xs file:font-semibold file:bg-black file:text-white hover:file:bg-red-600 file:transition-colors file:cursor-pointer cursor-pointer"
              />
              {selectedPdf ? (
                <div className="mt-2 flex items-center justify-between gap-2 text-[11px] font-mono text-emerald-700 font-medium">
                  <span className="inline-flex items-center gap-1.5 truncate">
                    <FileText className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">
                      {selectedPdf.name} ({formatFileSize(selectedPdf.size)})
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={clearSelectedPdf}
                    className="inline-flex items-center gap-0.5 text-slate-500 hover:text-red-700 font-sans cursor-pointer shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>Remove</span>
                  </button>
                </div>
              ) : (
                <div className="text-[11px] text-slate-500 mt-2">
                  Optional. Accepted format: PDF (.pdf) up to 25 MB.
                </div>
              )}
            </div>
          </div>

          <OperatorMultiSelect
            operators={operators}
            selectedIds={createForm.operatorIds}
            onChange={(operatorIds, operatorNames) =>
              setCreateForm((prev) => ({ ...prev, operatorIds, operatorNames }))
            }
            loading={operatorsLoading}
            disabled={saving}
          />

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Remarks</label>
            <textarea
              rows={2}
              maxLength={BLUEPRINT_LIMITS.EarnestMoney.remarks.maxLength}
              value={createForm.remarks}
              onChange={(e) => setCreateForm({ ...createForm, remarks: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 bg-black hover:bg-red-600 disabled:opacity-60 text-white text-xs font-semibold rounded-md transition-colors cursor-pointer"
            >
              {saving ? (selectedPdf ? 'Uploading PDF...' : 'Saving...') : 'Save EMD Record'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Preview EMD Copy PDF Modal */}
      <Modal
        open={Boolean(previewEntry)}
        onClose={closePreview}
        title={previewEntry ? `EMD Copy — ${previewEntry.workOrderNo} (${previewEntry.instrumentNo})` : 'EMD Copy Preview'}
        subtitle={
          previewEntry?.fileName
            ? `${previewEntry.fileName} · ${formatFileSize(previewEntry.fileSize)}`
            : 'PDF Document'
        }
      >
        <div className="space-y-4">
          {previewMissing ? (
            <div className="p-6 bg-slate-50 border border-slate-200 rounded-md text-center space-y-2">
              <p className="text-sm font-medium text-slate-800">
                {previewError ? 'Could not retrieve EMD Copy PDF' : 'EMD Copy PDF not found in storage'}
              </p>
              <p className="text-xs text-slate-500">
                {previewError ?? 'Upload or replace the PDF copy to view it across devices.'}
              </p>
            </div>
          ) : previewUrl ? (
            <iframe
              title={previewEntry?.fileName ?? 'EMD Copy PDF Preview'}
              src={previewUrl}
              className="w-full h-[60vh] border border-slate-200 rounded-md bg-white"
            />
          ) : (
            <div className="py-12 text-center text-xs text-slate-500">
              Loading EMD Copy PDF...
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            {!readOnly && previewEntry && previewMissing && (
              <button
                type="button"
                onClick={() => {
                  const targetId = previewEntry.id;
                  closePreview();
                  triggerRowPdfUpload(targetId);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-blue-700 hover:bg-blue-600 text-white text-xs font-semibold rounded-md cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Upload / Replace PDF</span>
              </button>
            )}
            {previewEntry && !previewMissing && (
              <button
                type="button"
                onClick={() => void handleDownload(previewEntry)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-blue-700 hover:bg-blue-600 text-white text-xs font-semibold rounded-md cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download PDF</span>
              </button>
            )}
            <button
              type="button"
              onClick={closePreview}
              className="px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md cursor-pointer"
            >
              Close
            </button>
          </div>
        </div>
      </Modal>

      {/* Withdraw EMD Modal */}
      <Modal
        open={Boolean(withdrawEntry)}
        onClose={() => setWithdrawEntry(null)}
        title={`Record EMD Withdrawal — ${withdrawEntry?.workOrderNo ?? ''}`}
        subtitle={`Instrument ${withdrawEntry?.instrumentNo ?? ''} · Deposited ${
          withdrawEntry ? formatCurrency(withdrawEntry.depositedAmount, currency) : ''
        }`}
      >
        <form onSubmit={handleWithdrawSubmit} className="space-y-4">
          {formError && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
              {formError}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Cumulative Withdrawn Amount *
              </label>
              <input
                type="number"
                min="0"
                max={withdrawEntry?.depositedAmount}
                step="0.01"
                required
                value={withdrawForm.withdrawnAmount}
                onChange={(e) => setWithdrawForm({ ...withdrawForm, withdrawnAmount: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Withdrawal Date *</label>
              <input
                type="date"
                required
                value={withdrawForm.withdrawalDate}
                onChange={(e) => setWithdrawForm({ ...withdrawForm, withdrawalDate: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Remarks</label>
            <textarea
              rows={2}
              maxLength={BLUEPRINT_LIMITS.EarnestMoney.remarks.maxLength}
              value={withdrawForm.remarks}
              onChange={(e) => setWithdrawForm({ ...withdrawForm, remarks: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setWithdrawEntry(null)}
              className="px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 bg-black hover:bg-red-600 disabled:opacity-60 text-white text-xs font-semibold rounded-md transition-colors cursor-pointer"
            >
              {saving ? 'Updating...' : 'Confirm Withdrawal'}
            </button>
          </div>
        </form>
      </Modal>

      <AssignOperatorsModal
        target={assignTarget}
        operators={operators}
        loading={operatorsLoading}
        onClose={() => setAssignTarget(null)}
      />
    </div>
  );
}
