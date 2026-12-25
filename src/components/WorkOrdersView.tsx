import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  Eye,
  FileDown,
  FileSpreadsheet,
  FileText,
  Lock,
  Pencil,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  attachWorkOrderFile,
  createWorkOrder,
  deleteWorkOrder,
  downloadWorkOrderFile,
  updateWorkOrder,
} from '../lib/firestoreService';
import { exportWorkOrdersAndPosExcel } from '../lib/excelExport';
import { formatCurrency, todayIsoDate } from '../lib/format';
import { exportWorkOrdersAndPosPdf } from '../lib/pdfExport';
import { BLUEPRINT_LIMITS } from '../lib/validation';
import type { WorkspaceMember } from '../types/domain';
import type {
  CurrencyCode,
  WorkOrder,
  WorkOrderStatus,
  WorkspaceProfile,
} from '../types/domain';
import { Modal } from './Modal';
import {
  AssignOperatorsModal,
  OperatorBadges,
  OperatorMultiSelect,
  type AssignOperatorsTarget,
} from './OperatorMultiSelect';

interface WorkOrdersViewProps {
  uid: string;
  workspace: WorkspaceProfile | null;
  workOrders: WorkOrder[];
  operators?: WorkspaceMember[];
  operatorsLoading?: boolean;
  readOnly?: boolean;
}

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

export function WorkOrdersView({
  uid,
  workspace,
  workOrders,
  operators = [],
  operatorsLoading = false,
  readOnly = false,
}: WorkOrdersViewProps) {
  const currency: CurrencyCode = workspace?.currencyCode ?? 'INR';
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [assignTarget, setAssignTarget] = useState<AssignOperatorsTarget | null>(null);

  const [woModalOpen, setWoModalOpen] = useState(false);
  const [editingWo, setEditingWo] = useState<WorkOrder | null>(null);
  const [woForm, setWoForm] = useState({
    workOrderNo: '',
    workOrderDate: todayIsoDate(),
    poNumber: '',
    poDate: '',
    title: '',
    clientName: '',
    contractValue: '',
    startDate: todayIsoDate(),
    targetDate: todayIsoDate(),
    status: 'Active' as WorkOrderStatus,
    notes: '',
    operatorIds: [] as string[],
    operatorNames: [] as string[],
  });
  const [selectedPdf, setSelectedPdf] = useState<File | null>(null);
  const pdfInputRef = useRef<HTMLInputElement | null>(null);
  const rowPdfInputRef = useRef<HTMLInputElement | null>(null);
  const pendingAttachIdRef = useRef<string | null>(null);

  const [woSaving, setWoSaving] = useState(false);
  const [woError, setWoError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [attachingId, setAttachingId] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const [previewWo, setPreviewWo] = useState<WorkOrder | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewMissing, setPreviewMissing] = useState(false);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const filteredWos = useMemo(() => {
    const q = search.trim().toLowerCase();
    return workOrders
      .filter((w) => {
        if (statusFilter !== 'ALL' && w.status !== statusFilter) return false;
        if (!q) return true;
        return (
          w.workOrderNo.toLowerCase().includes(q) ||
          w.poNumber.toLowerCase().includes(q) ||
          w.title.toLowerCase().includes(q) ||
          w.clientName.toLowerCase().includes(q) ||
          (w.fileName ?? '').toLowerCase().includes(q) ||
          (w.operatorNames ?? []).some((n) => n.toLowerCase().includes(q))
        );
      })
      .sort((a, b) => (b.workOrderDate || b.startDate).localeCompare(a.workOrderDate || a.startDate));
  }, [workOrders, search, statusFilter]);

  const openNewWo = () => {
    setEditingWo(null);
    setWoForm({
      workOrderNo: `WO-${new Date().getFullYear()}-${String(workOrders.length + 101)}`,
      workOrderDate: todayIsoDate(),
      poNumber: '',
      poDate: '',
      title: '',
      clientName: '',
      contractValue: '',
      startDate: todayIsoDate(),
      targetDate: todayIsoDate(),
      status: 'Active',
      notes: '',
      operatorIds: [],
      operatorNames: [],
    });
    setSelectedPdf(null);
    if (pdfInputRef.current) {
      pdfInputRef.current.value = '';
    }
    setWoError(null);
    setWoModalOpen(true);
  };

  const openEditWo = (wo: WorkOrder) => {
    setEditingWo(wo);
    setWoForm({
      workOrderNo: wo.workOrderNo,
      workOrderDate: wo.workOrderDate || wo.startDate || todayIsoDate(),
      poNumber: wo.poNumber || '',
      poDate: wo.poDate || '',
      title: wo.title,
      clientName: wo.clientName,
      contractValue: String(wo.contractValue),
      startDate: wo.startDate,
      targetDate: wo.targetDate,
      status: wo.status,
      notes: wo.notes,
      operatorIds: Array.isArray(wo.operatorIds) ? wo.operatorIds : [],
      operatorNames: Array.isArray(wo.operatorNames) ? wo.operatorNames : [],
    });
    setSelectedPdf(null);
    if (pdfInputRef.current) {
      pdfInputRef.current.value = '';
    }
    setWoError(null);
    setWoModalOpen(true);
  };

  const handleModalPdfChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    if (!file) {
      setSelectedPdf(null);
      return;
    }
    if (!isPdfFile(file)) {
      setWoError('Work Order Document must be a PDF file (.pdf).');
      e.target.value = '';
      setSelectedPdf(null);
      return;
    }
    if (file.size > MAX_PDF_BYTES) {
      setWoError('Work Order PDF size must be 25 MB or less.');
      e.target.value = '';
      setSelectedPdf(null);
      return;
    }
    setWoError(null);
    setSelectedPdf(file);
  };

  const clearSelectedPdf = () => {
    setSelectedPdf(null);
    if (pdfInputRef.current) {
      pdfInputRef.current.value = '';
    }
  };

  const handleSaveWo = async (e: React.FormEvent) => {
    e.preventDefault();
    setWoError(null);
    if (!woForm.workOrderNo.trim() || !woForm.workOrderDate || !woForm.title.trim() || !woForm.clientName.trim()) {
      setWoError('Work Order No, Work Order Date, Title, and Client Name are required.');
      return;
    }
    setWoSaving(true);
    try {
      if (editingWo) {
        await updateWorkOrder(
          editingWo.id,
          {
            workOrderDate: woForm.workOrderDate,
            poNumber: woForm.poNumber,
            poDate: woForm.poDate,
            title: woForm.title,
            clientName: woForm.clientName,
            contractValue: Number(woForm.contractValue || 0),
            startDate: editingWo.startDate || woForm.workOrderDate,
            targetDate: editingWo.targetDate || woForm.workOrderDate,
            status: woForm.status,
            notes: woForm.notes,
            operatorIds: woForm.operatorIds,
            operatorNames: woForm.operatorNames,
          },
          selectedPdf,
          uid,
        );
      } else {
        await createWorkOrder(
          uid,
          {
            workOrderNo: woForm.workOrderNo,
            workOrderDate: woForm.workOrderDate,
            poNumber: woForm.poNumber,
            poDate: woForm.poDate,
            title: woForm.title,
            clientName: woForm.clientName,
            contractValue: Number(woForm.contractValue || 0),
            startDate: woForm.workOrderDate,
            targetDate: woForm.workOrderDate,
            status: woForm.status,
            notes: woForm.notes,
            operatorIds: woForm.operatorIds,
            operatorNames: woForm.operatorNames,
          },
          selectedPdf,
        );
      }
      setWoModalOpen(false);
    } catch (err) {
      setWoError(err instanceof Error ? err.message : 'Failed to save work order.');
    } finally {
      setWoSaving(false);
    }
  };

  const triggerRowPdfUpload = (woId: string) => {
    setActionNotice(null);
    pendingAttachIdRef.current = woId;
    if (rowPdfInputRef.current) {
      rowPdfInputRef.current.value = '';
      rowPdfInputRef.current.click();
    }
  };

  const handleRowPdfChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    const woId = pendingAttachIdRef.current;
    pendingAttachIdRef.current = null;
    e.target.value = '';
    if (!file || !woId) return;

    if (!isPdfFile(file)) {
      setActionNotice('Work Order Document must be a PDF file (.pdf).');
      return;
    }
    if (file.size > MAX_PDF_BYTES) {
      setActionNotice('Work Order PDF size must be 25 MB or less.');
      return;
    }

    setAttachingId(woId);
    try {
      await attachWorkOrderFile(uid, woId, file);
    } catch (err) {
      setActionNotice(err instanceof Error ? err.message : 'Failed to upload Work Order PDF.');
    } finally {
      setAttachingId(null);
    }
  };

  const handlePreview = async (wo: WorkOrder) => {
    setActionNotice(null);
    setPreviewError(null);
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      setPreviewUrl(null);
    }
    setPreviewWo(wo);
    setPreviewMissing(false);
    try {
      const fileRec = await downloadWorkOrderFile(uid, wo);
      if (!fileRec) {
        setPreviewMissing(true);
        return;
      }
      setPreviewUrl(URL.createObjectURL(fileRec.blob));
    } catch (err) {
      setPreviewError(
        err instanceof Error ? err.message : 'Unable to load Work Order PDF from storage.',
      );
      setPreviewMissing(true);
    }
  };

  const handleDownload = async (wo: WorkOrder) => {
    setActionNotice(null);
    setDownloadingId(wo.id);
    try {
      const fileRec = await downloadWorkOrderFile(uid, wo);
      if (!fileRec) {
        setActionNotice(
          `Work Order PDF for "${wo.workOrderNo}" was not found. Use Upload / Replace PDF to attach it.`,
        );
        return;
      }
      const url = URL.createObjectURL(fileRec.blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileRec.fileName || wo.fileName || `${wo.workOrderNo}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setActionNotice('Unable to retrieve Work Order PDF from storage. Please try again.');
    } finally {
      setDownloadingId(null);
    }
  };

  const closePreview = () => {
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      setPreviewUrl(null);
    }
    setPreviewWo(null);
    setPreviewMissing(false);
    setPreviewError(null);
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
          <div className="relative w-full sm:w-68 min-w-0">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search WO No, P.O. No, title, client..."
              className="w-full pl-9 pr-3 py-2 sm:py-1.5 text-sm border border-slate-200 rounded-md bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700 min-w-0"
            />
          </div>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filter by status"
            className="w-full sm:w-auto min-w-0 px-3 py-2 sm:py-1.5 text-sm border border-slate-200 rounded-md bg-white text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
          >
            <option value="ALL">All Status</option>
            {BLUEPRINT_LIMITS.WorkOrder.statuses.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => exportWorkOrdersAndPosExcel(workspace, filteredWos, [])}
            disabled={workOrders.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 text-slate-700 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
            <span>Export Excel</span>
          </button>
          <button
            type="button"
            onClick={() => exportWorkOrdersAndPosPdf(workspace, filteredWos, [])}
            disabled={workOrders.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 text-slate-700 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap"
          >
            <FileDown className="w-3.5 h-3.5" />
            <span>Export PDF</span>
          </button>
          {!readOnly && (
            <button
              type="button"
              onClick={openNewWo}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-black hover:bg-red-600 text-white text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New Work Order</span>
            </button>
          )}
        </div>
      </div>

      {/* Work Orders Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                <th className="py-3 px-4 whitespace-nowrap">Work Order No & Date</th>
                <th className="py-3 px-4 whitespace-nowrap">P.O. No & Date</th>
                <th className="py-3 px-4">Project & Client</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Contract Value</th>
                <th className="py-3 px-4 whitespace-nowrap">Status</th>
                <th className="py-3 px-4 whitespace-nowrap">Document (PDF)</th>
                {!readOnly && <th className="py-3 px-4 text-right whitespace-nowrap">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {filteredWos.length === 0 ? (
                <tr>
                  <td colSpan={readOnly ? 6 : 7} className="py-12 px-4 text-center text-slate-500">
                    {readOnly
                      ? 'No work orders match the current view.'
                      : 'No work orders match the current view. Click “New Work Order” to create one.'}
                  </td>
                </tr>
              ) : (
                filteredWos.map((wo) => {
                  const isTerminal = wo.status === 'Completed' || wo.status === 'Cancelled';
                  const hasPdf = Boolean(wo.hasCloudFile || wo.fileName);
                  const isAttaching = attachingId === wo.id;
                  return (
                    <tr key={wo.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="font-mono text-xs font-semibold text-blue-700">
                          {wo.workOrderNo}
                        </div>
                        <div className="font-mono text-xs text-slate-500 tabular-nums">
                          {wo.workOrderDate || wo.startDate}
                        </div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="font-mono text-xs font-medium text-slate-900">
                          {wo.poNumber || '—'}
                        </div>
                        <div className="font-mono text-xs text-slate-500 tabular-nums">
                          {wo.poDate || '—'}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-900">{wo.title}</div>
                        <div className="text-xs text-slate-500">{wo.clientName}</div>
                        <div className="mt-1">
                          <OperatorBadges
                            names={wo.operatorNames}
                            canEdit={!readOnly}
                            onClick={() =>
                              setAssignTarget({
                                collection: 'work-orders',
                                id: wo.id,
                                label: wo.workOrderNo,
                                operatorIds: wo.operatorIds,
                                operatorNames: wo.operatorNames,
                              })
                            }
                          />
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-medium text-slate-900 whitespace-nowrap">
                        {formatCurrency(wo.contractValue, currency)}
                      </td>
                      <td className="py-3 px-4 text-xs whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 font-medium ${
                            wo.status === 'Active'
                              ? 'text-emerald-700'
                              : wo.status === 'On Hold'
                              ? 'text-amber-700'
                              : wo.status === 'Completed'
                              ? 'text-blue-700'
                              : 'text-red-700'
                          }`}
                        >
                          {isTerminal && <Lock className="w-3 h-3" />}
                          {wo.status}
                        </span>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        {hasPdf ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => void handlePreview(wo)}
                              className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-blue-700 hover:bg-blue-50 rounded transition-colors cursor-pointer"
                              title={wo.fileName || 'View Work Order PDF'}
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span className="max-w-[120px] truncate">
                                {wo.fileName || 'View PDF'}
                              </span>
                            </button>
                            <button
                              type="button"
                              disabled={downloadingId === wo.id}
                              onClick={() => void handleDownload(wo)}
                              className="p-1 text-slate-500 hover:text-slate-900 hover:bg-slate-100 disabled:opacity-40 rounded cursor-pointer"
                              title="Download Work Order PDF"
                            >
                              <Download className="w-3.5 h-3.5" />
                            </button>
                            {!readOnly && (
                              <button
                                type="button"
                                disabled={isAttaching}
                                onClick={() => triggerRowPdfUpload(wo.id)}
                                className="p-1 text-slate-500 hover:text-slate-900 hover:bg-slate-100 disabled:opacity-40 rounded cursor-pointer"
                                title="Replace Work Order PDF"
                              >
                                <Upload className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        ) : !readOnly ? (
                          <button
                            type="button"
                            disabled={isAttaching}
                            onClick={() => triggerRowPdfUpload(wo.id)}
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
                                onClick={() => openEditWo(wo)}
                                className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded transition-colors cursor-pointer"
                                title="Edit Work Order"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => deleteWorkOrder(wo.id, uid)}
                              className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded transition-colors cursor-pointer"
                              title="Delete Work Order"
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

      {/* Create / Edit Work Order Modal */}
      <Modal
        open={woModalOpen}
        onClose={() => setWoModalOpen(false)}
        title={editingWo ? `Edit Work Order ${editingWo.workOrderNo}` : 'New Work Order'}
        subtitle="Record Work Order No, Work Order Date, P.O. No, and P.O. Date. Completed or Cancelled orders lock against edits."
      >
        <form onSubmit={handleSaveWo} className="space-y-4">
          {woError && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
              {woError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Work Order No *</label>
              <input
                type="text"
                required
                disabled={Boolean(editingWo)}
                maxLength={BLUEPRINT_LIMITS.WorkOrder.workOrderNo.maxLength}
                value={woForm.workOrderNo}
                onChange={(e) => setWoForm({ ...woForm, workOrderNo: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md disabled:bg-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Work Order Date *</label>
              <input
                type="date"
                required
                value={woForm.workOrderDate}
                onChange={(e) => setWoForm({ ...woForm, workOrderDate: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">P.O. No</label>
              <input
                type="text"
                placeholder="e.g. PO-2026-4501"
                maxLength={BLUEPRINT_LIMITS.WorkOrder.poNumber.maxLength}
                value={woForm.poNumber}
                onChange={(e) => setWoForm({ ...woForm, poNumber: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">P.O. Date</label>
              <input
                type="date"
                value={woForm.poDate}
                onChange={(e) => setWoForm({ ...woForm, poDate: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Project / Work Title *</label>
            <textarea
              rows={3}
              required
              maxLength={BLUEPRINT_LIMITS.WorkOrder.title.maxLength}
              value={woForm.title}
              onChange={(e) => setWoForm({ ...woForm, title: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Client / Department *</label>
              <input
                type="text"
                required
                maxLength={BLUEPRINT_LIMITS.WorkOrder.clientName.maxLength}
                value={woForm.clientName}
                onChange={(e) => setWoForm({ ...woForm, clientName: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Contract Value *</label>
              <input
                type="number"
                min="0"
                step="0.01"
                required
                value={woForm.contractValue}
                onChange={(e) => setWoForm({ ...woForm, contractValue: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
              <select
                value={woForm.status}
                onChange={(e) => setWoForm({ ...woForm, status: e.target.value as WorkOrderStatus })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                {BLUEPRINT_LIMITS.WorkOrder.statuses.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {editingWo ? 'Replace Work Order Document (PDF)' : 'Upload Work Order Document (PDF)'}
            </label>
            <div className="border border-dashed border-slate-300 rounded-md p-3 bg-slate-50">
              <input
                ref={pdfInputRef}
                type="file"
                accept=".pdf,application/pdf"
                onChange={handleModalPdfChange}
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
              ) : editingWo?.fileName ? (
                <div className="text-[11px] font-mono text-slate-600 mt-2">
                  Current PDF: {editingWo.fileName} ({formatFileSize(editingWo.fileSize)})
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
            selectedIds={woForm.operatorIds}
            onChange={(operatorIds, operatorNames) =>
              setWoForm((prev) => ({ ...prev, operatorIds, operatorNames }))
            }
            loading={operatorsLoading}
            disabled={woSaving}
          />

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Notes</label>
            <textarea
              rows={2}
              maxLength={BLUEPRINT_LIMITS.WorkOrder.notes.maxLength}
              value={woForm.notes}
              onChange={(e) => setWoForm({ ...woForm, notes: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setWoModalOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={woSaving}
              className="px-4 py-2 bg-black hover:bg-red-600 disabled:opacity-60 text-white text-xs font-semibold rounded-md transition-colors cursor-pointer"
            >
              {woSaving
                ? selectedPdf
                  ? 'Uploading PDF...'
                  : 'Saving...'
                : editingWo
                  ? 'Save Changes'
                  : 'Create Work Order'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Preview Work Order PDF Modal */}
      <Modal
        open={Boolean(previewWo)}
        onClose={closePreview}
        title={previewWo ? `Work Order Document — ${previewWo.workOrderNo}` : 'Work Order Document Preview'}
        subtitle={
          previewWo?.fileName
            ? `${previewWo.fileName} · ${formatFileSize(previewWo.fileSize)}`
            : 'PDF Document'
        }
      >
        <div className="space-y-4">
          {previewMissing ? (
            <div className="p-6 bg-slate-50 border border-slate-200 rounded-md text-center space-y-2">
              <p className="text-sm font-medium text-slate-800">
                {previewError ? 'Could not retrieve Work Order PDF' : 'Work Order PDF not found in storage'}
              </p>
              <p className="text-xs text-slate-500">
                {previewError ?? 'Upload or replace the PDF document to view it across devices.'}
              </p>
            </div>
          ) : previewUrl ? (
            <iframe
              title={previewWo?.fileName ?? 'Work Order PDF Preview'}
              src={previewUrl}
              className="w-full h-[60vh] border border-slate-200 rounded-md bg-white"
            />
          ) : (
            <div className="py-12 text-center text-xs text-slate-500">
              Loading Work Order PDF...
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            {!readOnly && previewWo && previewMissing && (
              <button
                type="button"
                onClick={() => {
                  const targetId = previewWo.id;
                  closePreview();
                  triggerRowPdfUpload(targetId);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-blue-700 hover:bg-blue-600 text-white text-xs font-semibold rounded-md cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Upload / Replace PDF</span>
              </button>
            )}
            {previewWo && !previewMissing && (
              <button
                type="button"
                onClick={() => void handleDownload(previewWo)}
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

      <AssignOperatorsModal
        target={assignTarget}
        operators={operators}
        loading={operatorsLoading}
        onClose={() => setAssignTarget(null)}
      />
    </div>
  );
}
