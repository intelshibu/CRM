import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Cloud,
  Download,
  Eye,
  FileCheck2,
  FileDown,
  FileSpreadsheet,
  FileText,
  Pencil,
  Plus,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import { isCurrentUserVerified } from '../lib/authSession';
import {
  createFirmDocument,
  deleteFirmDocument,
  downloadDocumentFromCloud,
  syncLocalDocumentToCloud,
  updateFirmDocument,
} from '../lib/firestoreService';
import { getDocumentFile } from '../lib/documentStorage';
import { exportFirmDocumentsExcel } from '../lib/excelExport';
import { todayIsoDate } from '../lib/format';
import { exportFirmDocumentsPdf } from '../lib/pdfExport';
import { BLUEPRINT_LIMITS } from '../lib/validation';
import type { FirmDocument, WorkspaceProfile } from '../types/domain';
import { Modal } from './Modal';

interface OfficialDocumentsViewProps {
  uid: string;
  workspace: WorkspaceProfile | null;
  firmDocuments: FirmDocument[];
  readOnly?: boolean;
}

const REQUIRED_SLOTS = BLUEPRINT_LIMITS.FirmDocument.standardTypes.filter(
  (t) => t !== 'Other Official Document',
);

const MAX_FILE_BYTES = BLUEPRINT_LIMITS.FirmDocument.maxFileBytes; // 25 MB

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

const NO_EXPIRY_TYPES = new Set<string>(BLUEPRINT_LIMITS.FirmDocument.noExpiryTypes);

function hasExpiryField(documentType: string): boolean {
  return !NO_EXPIRY_TYPES.has(documentType);
}

function getExpiryStatus(
  documentType: string,
  expiryDate: string,
): {
  code: 'NO_EXPIRY' | 'VALID' | 'EXPIRING' | 'EXPIRED';
  label: string;
  className: string;
} {
  if (!hasExpiryField(documentType) || !expiryDate) {
    return { code: 'NO_EXPIRY', label: 'No Expiry', className: 'text-slate-500' };
  }
  const today = todayIsoDate();
  if (expiryDate < today) {
    return { code: 'EXPIRED', label: 'Expired', className: 'text-red-700 font-semibold' };
  }
  const todayMs = new Date(`${today}T00:00:00`).getTime();
  const expMs = new Date(`${expiryDate}T00:00:00`).getTime();
  const diffDays = Math.ceil((expMs - todayMs) / (1000 * 60 * 60 * 24));
  if (diffDays <= 30) {
    return {
      code: 'EXPIRING',
      label: `Expiring in ${diffDays}d`,
      className: 'text-amber-700 font-semibold',
    };
  }
  return { code: 'VALID', label: 'Valid', className: 'text-emerald-700 font-medium' };
}

export function OfficialDocumentsView({
  uid,
  workspace,
  firmDocuments,
  readOnly = false,
}: OfficialDocumentsViewProps) {
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [validityFilter, setValidityFilter] = useState('ALL');

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<FirmDocument | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [form, setForm] = useState({
    documentType: 'PAN Card',
    documentTitle: '',
    documentNumber: '',
    issuingAuthority: '',
    issueDate: '',
    expiryDate: '',
    remarks: '',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const [previewDoc, setPreviewDoc] = useState<FirmDocument | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewMime, setPreviewMime] = useState<string>('');
  const [previewMissingFile, setPreviewMissingFile] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const syncedAttemptedRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  // Automatically migrate any pre-existing local browser files to cloud chunks when opened on the originating browser
  useEffect(() => {
    if (!uid || readOnly || !isCurrentUserVerified()) return;
    const pendingDocs = firmDocuments.filter(
      (d) => !d.hasCloudFile && !syncedAttemptedRef.current.has(d.id),
    );
    if (pendingDocs.length === 0) return;

    let cancelled = false;
    (async () => {
      for (const d of pendingDocs) {
        if (cancelled) break;
        syncedAttemptedRef.current.add(d.id);
        try {
          const localRec = await getDocumentFile(d.id);
          if (localRec && !cancelled) {
            await syncLocalDocumentToCloud(uid, d.id, localRec.blob);
          }
        } catch {
          // Will retry on next reload or when user clicks Edit -> Save
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [uid, readOnly, firmDocuments]);

  const docsByType = useMemo(() => {
    const map = new Map<string, FirmDocument[]>();
    for (const d of firmDocuments) {
      const list = map.get(d.documentType) ?? [];
      list.push(d);
      map.set(d.documentType, list);
    }
    return map;
  }, [firmDocuments]);

  const stats = useMemo(() => {
    const checklistCompleted = REQUIRED_SLOTS.filter((t) => (docsByType.get(t)?.length ?? 0) > 0).length;
    let expiredOrExpiring = 0;
    let validOrPermanent = 0;
    for (const d of firmDocuments) {
      const st = getExpiryStatus(d.documentType, d.expiryDate).code;
      if (st === 'EXPIRED' || st === 'EXPIRING') expiredOrExpiring += 1;
      else validOrPermanent += 1;
    }
    return {
      total: firmDocuments.length,
      checklistCompleted,
      validOrPermanent,
      expiredOrExpiring,
    };
  }, [firmDocuments, docsByType]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return firmDocuments
      .filter((d) => {
        if (typeFilter !== 'ALL' && d.documentType !== typeFilter) return false;
        const status = getExpiryStatus(d.documentType, d.expiryDate).code;
        if (validityFilter === 'VALID' && status !== 'VALID' && status !== 'NO_EXPIRY') return false;
        if (validityFilter === 'EXPIRING' && status !== 'EXPIRING') return false;
        if (validityFilter === 'EXPIRED' && status !== 'EXPIRED') return false;
        if (!q) return true;
        return (
          d.documentType.toLowerCase().includes(q) ||
          d.documentTitle.toLowerCase().includes(q) ||
          d.documentNumber.toLowerCase().includes(q) ||
          d.issuingAuthority.toLowerCase().includes(q) ||
          d.fileName.toLowerCase().includes(q) ||
          d.remarks.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => a.documentType.localeCompare(b.documentType));
  }, [firmDocuments, search, typeFilter, validityFilter]);

  const openUploadModal = (presetType = 'PAN Card') => {
    setEditing(null);
    setSelectedFile(null);
    setForm({
      documentType: presetType,
      documentTitle: '',
      documentNumber: '',
      issuingAuthority: '',
      issueDate: '',
      expiryDate: '',
      remarks: '',
    });
    setError(null);
    setModalOpen(true);
  };

  const openEditModal = (docItem: FirmDocument) => {
    setEditing(docItem);
    setSelectedFile(null);
    setForm({
      documentType: docItem.documentType,
      documentTitle: docItem.documentTitle,
      documentNumber: docItem.documentNumber,
      issuingAuthority: docItem.issuingAuthority,
      issueDate: docItem.issueDate,
      expiryDate: hasExpiryField(docItem.documentType) ? docItem.expiryDate : '',
      remarks: docItem.remarks,
    });
    setError(null);
    setModalOpen(true);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    if (!file) {
      setSelectedFile(null);
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      setError('File size must be 25 MB or less.');
      e.target.value = '';
      return;
    }
    setError(null);
    setSelectedFile(file);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!form.documentType.trim() || !form.documentNumber.trim()) {
      setError('Document Type and Document / Certificate Number are required.');
      return;
    }
    if (!editing && !selectedFile) {
      setError('Please select a PDF or image file to upload.');
      return;
    }

    const effectiveExpiry = hasExpiryField(form.documentType) ? form.expiryDate : '';

    setSaving(true);
    try {
      if (editing) {
        await updateFirmDocument(
          uid,
          editing.id,
          {
            documentType: form.documentType,
            documentTitle: form.documentTitle,
            documentNumber: form.documentNumber,
            issuingAuthority: form.issuingAuthority,
            issueDate: form.issueDate,
            expiryDate: effectiveExpiry,
            fileName: editing.fileName,
            fileType: editing.fileType,
            fileSize: editing.fileSize,
            hasLocalFile: editing.hasLocalFile,
            hasCloudFile: editing.hasCloudFile,
            chunkCount: editing.chunkCount,
            remarks: form.remarks,
          },
          selectedFile,
        );
      } else if (selectedFile) {
        await createFirmDocument(
          uid,
          {
            documentType: form.documentType,
            documentTitle: form.documentTitle,
            documentNumber: form.documentNumber,
            issuingAuthority: form.issuingAuthority,
            issueDate: form.issueDate,
            expiryDate: effectiveExpiry,
            fileName: selectedFile.name,
            fileType: selectedFile.type || 'application/octet-stream',
            fileSize: selectedFile.size,
            hasLocalFile: true,
            remarks: form.remarks,
          },
          selectedFile,
        );
      }
      setModalOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save document.');
    } finally {
      setSaving(false);
    }
  };

  const resolveDocumentFile = async (
    docItem: FirmDocument,
  ): Promise<{ fileName: string; fileType: string; blob: Blob } | null> => {
    const localRec = await getDocumentFile(docItem.id);
    if (localRec) {
      return localRec;
    }
    return downloadDocumentFromCloud(uid, docItem);
  };

  const handlePreview = async (docItem: FirmDocument) => {
    setActionNotice(null);
    setPreviewError(null);
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      setPreviewUrl(null);
    }
    setPreviewDoc(docItem);
    setPreviewMissingFile(false);
    try {
      const fileRec = await resolveDocumentFile(docItem);
      if (!fileRec) {
        setPreviewMissingFile(true);
        return;
      }
      const url = URL.createObjectURL(fileRec.blob);
      setPreviewUrl(url);
      setPreviewMime(fileRec.fileType || docItem.fileType);
    } catch (err) {
      setPreviewError(
        err instanceof Error ? err.message : 'Unable to load document file from cloud storage.',
      );
      setPreviewMissingFile(true);
    }
  };

  const handleDownload = async (docItem: FirmDocument) => {
    setActionNotice(null);
    setDownloadingId(docItem.id);
    try {
      const fileRec = await resolveDocumentFile(docItem);
      if (!fileRec) {
        setActionNotice(
          `"${docItem.fileName}" was uploaded before cloud file sync was enabled and is not in this browser yet. Click Edit on this row to attach or replace the file so it syncs to the cloud.`,
        );
        return;
      }
      const url = URL.createObjectURL(fileRec.blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileRec.fileName || docItem.fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setActionNotice('Unable to retrieve document file from cloud storage. Please try again.');
    } finally {
      setDownloadingId(null);
    }
  };

  const closePreview = () => {
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      setPreviewUrl(null);
    }
    setPreviewDoc(null);
    setPreviewMissingFile(false);
    setPreviewError(null);
  };

  return (
    <div className="space-y-5">
      {/* Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Compliance Checklist Ready</div>
          <div className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">
            {stats.checklistCompleted} / {REQUIRED_SLOTS.length}{' '}
            <span className="text-xs font-normal text-slate-500">
              ({stats.total} Total Files)
            </span>
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Valid / Permanent Docs</div>
          <div className="text-xl font-bold font-mono tabular-nums text-emerald-700 mt-1">
            {stats.validOrPermanent}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Expiring (30d) / Expired</div>
          <div
            className={`text-xl font-bold font-mono tabular-nums mt-1 ${
              stats.expiredOrExpiring > 0 ? 'text-red-700' : 'text-slate-700'
            }`}
          >
            {stats.expiredOrExpiring}
          </div>
        </div>
      </div>

      {/* Standard Official Documents Quick Checklist */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Firm Statutory & License Checklist
            </h2>
            <p className="text-xs text-slate-500">
              {readOnly
                ? 'Click any uploaded checklist item to preview or download its file.'
                : 'Click any pending slot to upload the certificate or click an uploaded item to preview it.'}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2.5">
          {REQUIRED_SLOTS.map((slotType) => {
            const matching = docsByType.get(slotType) ?? [];
            const firstDoc = matching[0];
            const expiry = firstDoc ? getExpiryStatus(firstDoc.documentType, firstDoc.expiryDate) : null;
            const canClick = Boolean(firstDoc) || !readOnly;
            return (
              <button
                key={slotType}
                type="button"
                disabled={!canClick}
                onClick={() => {
                  if (firstDoc) {
                    void handlePreview(firstDoc);
                  } else if (!readOnly) {
                    openUploadModal(slotType);
                  }
                }}
                className={`text-left p-3 rounded-md border transition-colors flex items-start justify-between gap-2 ${
                  firstDoc
                    ? 'bg-slate-50/70 border-slate-200 hover:border-blue-300 hover:bg-blue-50/30 cursor-pointer'
                    : readOnly
                      ? 'bg-white border-dashed border-slate-200 cursor-default opacity-80'
                      : 'bg-white border-dashed border-slate-300 hover:border-blue-500 hover:bg-blue-50/30 cursor-pointer'
                }`}
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-900 truncate">{slotType}</div>
                  {firstDoc ? (
                    <div className="mt-1 space-y-0.5">
                      <div className="text-[11px] font-mono text-slate-600 truncate">
                        {firstDoc.documentNumber}
                      </div>
                      <div className={`text-[11px] ${expiry?.className}`}>
                        {expiry?.label}
                        {matching.length > 1 ? ` · ${matching.length} files` : ''}
                      </div>
                    </div>
                  ) : readOnly ? (
                    <div className="text-[11px] text-slate-400 font-medium mt-1">
                      Not uploaded yet
                    </div>
                  ) : (
                    <div className="text-[11px] text-blue-700 font-medium mt-1">
                      + Upload Document
                    </div>
                  )}
                </div>
                <div className="shrink-0 mt-0.5">
                  {firstDoc ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  ) : !readOnly ? (
                    <Upload className="w-4 h-4 text-slate-400" />
                  ) : null}
                </div>
              </button>
            );
          })}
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
      <div className="bg-white border border-slate-200 rounded-lg p-3.5 sm:p-4 flex flex-col xl:flex-row xl:items-center justify-between gap-3 sm:gap-4 min-w-0">
        <div className="grid grid-cols-1 sm:flex sm:flex-wrap items-center gap-2.5 sm:gap-3 w-full xl:w-auto min-w-0">
          <div className="relative w-full sm:w-60 min-w-0">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search doc type, number, holder..."
              className="w-full pl-9 pr-3 py-2 sm:py-1.5 text-sm border border-slate-200 rounded-md min-w-0"
            />
          </div>

          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            aria-label="Filter by Document Type"
            className="w-full sm:w-auto sm:max-w-[240px] min-w-0 px-3 py-2 sm:py-1.5 text-sm border border-slate-200 rounded-md bg-white text-slate-700"
          >
            <option value="ALL">All Document Types</option>
            {BLUEPRINT_LIMITS.FirmDocument.standardTypes.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>

          <select
            value={validityFilter}
            onChange={(e) => setValidityFilter(e.target.value)}
            aria-label="Filter by Validity"
            className="w-full sm:w-auto min-w-0 px-3 py-2 sm:py-1.5 text-sm border border-slate-200 rounded-md bg-white text-slate-700"
          >
            <option value="ALL">All Validity States</option>
            <option value="VALID">Valid / No Expiry</option>
            <option value="EXPIRING">Expiring Within 30d</option>
            <option value="EXPIRED">Expired</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => exportFirmDocumentsExcel(workspace, filtered)}
            disabled={filtered.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 text-slate-700 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
            <span>Export Excel</span>
          </button>
          <button
            type="button"
            onClick={() => exportFirmDocumentsPdf(workspace, filtered)}
            disabled={filtered.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 text-slate-700 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap"
          >
            <FileDown className="w-3.5 h-3.5" />
            <span>Export PDF</span>
          </button>
          {!readOnly && (
            <button
              type="button"
              onClick={() => openUploadModal('PAN Card')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-black hover:bg-red-600 text-white text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Upload Document</span>
            </button>
          )}
        </div>
      </div>

      {/* Documents Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                <th className="py-3 px-4">Document Type & Holder</th>
                <th className="py-3 px-4 whitespace-nowrap">Document / License No.</th>
                <th className="py-3 px-4 whitespace-nowrap">Issue Date</th>
                <th className="py-3 px-4 whitespace-nowrap">Expiry & Validity</th>
                <th className="py-3 px-4">Uploaded File</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 px-4 text-center text-slate-500">
                    {readOnly
                      ? 'No official documents uploaded matching this filter.'
                      : 'No official documents uploaded matching this filter. Click a checklist card above or "Upload Document" to add certificates.'}
                  </td>
                </tr>
              ) : (
                filtered.map((docItem) => {
                  const showExpiry = hasExpiryField(docItem.documentType);
                  const expiry = getExpiryStatus(docItem.documentType, docItem.expiryDate);
                  return (
                    <tr key={docItem.id} className="hover:bg-slate-50/70 transition-colors align-top">
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-900 flex items-center gap-2">
                          <FileCheck2 className="w-4 h-4 text-blue-700 shrink-0" />
                          <span>{docItem.documentType}</span>
                        </div>
                        {(docItem.documentTitle || docItem.issuingAuthority) && (
                          <div className="text-xs text-slate-500 mt-0.5 pl-6">
                            {[docItem.documentTitle, docItem.issuingAuthority]
                              .filter(Boolean)
                              .join(' · ')}
                          </div>
                        )}
                        {docItem.remarks && (
                          <div className="text-xs text-slate-400 mt-0.5 pl-6 max-w-xs truncate">
                            {docItem.remarks}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs font-semibold text-slate-800 whitespace-nowrap">
                        {docItem.documentNumber}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                        {docItem.issueDate || '—'}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="font-mono text-xs text-slate-800 tabular-nums">
                          {showExpiry && docItem.expiryDate ? docItem.expiryDate : '—'}
                        </div>
                        <div className={`text-xs ${expiry.className}`}>{expiry.label}</div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-1.5 text-xs text-slate-800 font-medium">
                          <FileText className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          <span className="max-w-[200px] truncate">{docItem.fileName}</span>
                        </div>
                        <div className="flex items-center gap-2 text-[11px] font-mono text-slate-500 pl-5 mt-0.5">
                          <span>{formatFileSize(docItem.fileSize)}</span>
                          {docItem.hasCloudFile ? (
                            <span className="inline-flex items-center gap-1 font-sans text-emerald-700 font-medium">
                              <Cloud className="w-3 h-3" />
                              Cloud Synced
                            </span>
                          ) : (
                            <span className="font-sans text-amber-700 font-medium">
                              Local Only — Re-attach to Sync
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handlePreview(docItem)}
                            className="p-1.5 text-blue-700 hover:bg-blue-50 rounded cursor-pointer"
                            title="View document"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={downloadingId === docItem.id}
                            onClick={() => handleDownload(docItem)}
                            className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 disabled:opacity-40 rounded cursor-pointer"
                            title={downloadingId === docItem.id ? 'Downloading...' : 'Download file'}
                          >
                            <Download className="w-3.5 h-3.5" />
                          </button>
                          {!readOnly && (
                            <>
                              <button
                                type="button"
                                onClick={() => openEditModal(docItem)}
                                className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded cursor-pointer"
                                title="Edit details / replace file"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => deleteFirmDocument(uid, docItem.id)}
                                className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded cursor-pointer"
                                title="Delete document"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Upload / Edit Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? `Edit Document — ${editing.documentType}` : 'Upload Official Document'}
        subtitle="Record statutory registration details and attach the scanned PDF or image copy."
      >
        <form onSubmit={handleSave} className="space-y-4">
          {error && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Document Type *
              </label>
              <select
                required
                value={form.documentType}
                onChange={(e) => {
                  const nextType = e.target.value;
                  setForm({
                    ...form,
                    documentType: nextType,
                    expiryDate: hasExpiryField(nextType) ? form.expiryDate : '',
                  });
                }}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                {BLUEPRINT_LIMITS.FirmDocument.standardTypes.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Document / Certificate No. *
              </label>
              <input
                type="text"
                required
                maxLength={BLUEPRINT_LIMITS.FirmDocument.documentNumber.maxLength}
                value={form.documentNumber}
                onChange={(e) => setForm({ ...form, documentNumber: e.target.value })}
                placeholder="e.g., AABCS1234F / LIC-2026-01"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Holder Name / FY / Title
              </label>
              <input
                type="text"
                maxLength={BLUEPRINT_LIMITS.FirmDocument.documentTitle.maxLength}
                value={form.documentTitle}
                onChange={(e) => setForm({ ...form, documentTitle: e.target.value })}
                placeholder="e.g., Workmen name, FY 2025-26, Shiv Enterprise"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Issuing Authority
              </label>
              <input
                type="text"
                maxLength={BLUEPRINT_LIMITS.FirmDocument.issuingAuthority.maxLength}
                value={form.issuingAuthority}
                onChange={(e) => setForm({ ...form, issuingAuthority: e.target.value })}
                placeholder="e.g., Income Tax Dept, MSME, PWD, Labour Dept"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div className={`grid grid-cols-1 ${hasExpiryField(form.documentType) ? 'sm:grid-cols-2' : ''} gap-4`}>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Issue Date
              </label>
              <input
                type="date"
                value={form.issueDate}
                onChange={(e) => setForm({ ...form, issueDate: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>

            {hasExpiryField(form.documentType) && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Expiry / Renewal Date
                </label>
                <input
                  type="date"
                  value={form.expiryDate}
                  onChange={(e) => setForm({ ...form, expiryDate: e.target.value })}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                />
              </div>
            )}
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {editing ? 'Replace Document File (Optional)' : 'Upload Document File (PDF / Image) *'}
            </label>
            <div className="border border-dashed border-slate-300 rounded-md p-3.5 bg-slate-50">
              <input
                type="file"
                accept=".pdf,.png,.jpg,.jpeg,.webp,application/pdf,image/*"
                onChange={handleFileChange}
                className="block w-full text-xs text-slate-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border-0 file:text-xs file:font-semibold file:bg-black file:text-white hover:file:bg-red-600 file:transition-colors file:cursor-pointer cursor-pointer"
              />
              <div className="text-[11px] text-slate-500 mt-2">
                {selectedFile ? (
                  <span className="font-mono text-emerald-700 font-medium">
                    Selected: {selectedFile.name} ({formatFileSize(selectedFile.size)})
                  </span>
                ) : editing ? (
                  <span className="font-mono text-slate-600">
                    Current file: {editing.fileName} ({formatFileSize(editing.fileSize)})
                  </span>
                ) : (
                  'Accepted: PDF, PNG, JPG, WEBP up to 25 MB. Synced to cloud for access across all browsers and devices.'
                )}
              </div>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Remarks / Notes</label>
            <textarea
              rows={2}
              maxLength={BLUEPRINT_LIMITS.FirmDocument.remarks.maxLength}
              value={form.remarks}
              onChange={(e) => setForm({ ...form, remarks: e.target.value })}
              placeholder="License class, renewal notes, or scope details..."
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 bg-black hover:bg-red-600 disabled:opacity-60 text-white text-xs font-semibold rounded-md transition-colors cursor-pointer"
            >
              {saving
                ? selectedFile
                  ? 'Uploading to Cloud...'
                  : 'Saving...'
                : editing
                  ? 'Save Changes'
                  : 'Upload & Save Document'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Preview Modal */}
      <Modal
        open={Boolean(previewDoc)}
        onClose={closePreview}
        title={previewDoc ? `${previewDoc.documentType} — ${previewDoc.documentNumber}` : 'Document Preview'}
        subtitle={
          previewDoc
            ? `${previewDoc.fileName} · ${formatFileSize(previewDoc.fileSize)}${
                hasExpiryField(previewDoc.documentType) && previewDoc.expiryDate
                  ? ` · Expires ${previewDoc.expiryDate}`
                  : ''
              }`
            : ''
        }
      >
        <div className="space-y-4">
          {previewMissingFile ? (
            <div className="p-6 bg-slate-50 border border-slate-200 rounded-md text-center space-y-2">
              <p className="text-sm font-medium text-slate-800">
                {previewError ? 'Could not retrieve document file' : 'Cloud file copy not synced yet'}
              </p>
              <p className="text-xs text-slate-500">
                {previewError
                  ? previewError
                  : 'This document was uploaded before cloud file sync was enabled, so its file only exists in the browser where it was originally uploaded. Click Attach / Replace File below to upload it to cloud storage, or open the original browser once to auto-sync it.'}
              </p>
            </div>
          ) : previewUrl ? (
            previewMime.startsWith('image/') ? (
              <div className="bg-slate-100 rounded-md p-2 flex items-center justify-center">
                <img
                  src={previewUrl}
                  alt={previewDoc?.documentType ?? 'Uploaded document'}
                  className="max-h-[60vh] rounded object-contain"
                />
              </div>
            ) : previewMime === 'application/pdf' ||
              previewDoc?.fileName.toLowerCase().endsWith('.pdf') ? (
              <iframe
                title={previewDoc?.fileName ?? 'PDF Preview'}
                src={previewUrl}
                className="w-full h-[60vh] border border-slate-200 rounded-md bg-white"
              />
            ) : (
              <div className="p-6 bg-slate-50 border border-slate-200 rounded-md text-center text-xs text-slate-600">
                Preview is not available for this file type. Use Download File to open it.
              </div>
            )
          ) : (
            <div className="py-12 text-center text-xs text-slate-500">
              Loading document preview{previewDoc?.hasCloudFile ? ' from cloud' : ''}...
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            {!readOnly && previewDoc && previewMissingFile && (
              <button
                type="button"
                onClick={() => {
                  const target = previewDoc;
                  closePreview();
                  openEditModal(target);
                }}
                className="px-3.5 py-2 bg-blue-700 hover:bg-blue-600 text-white text-xs font-semibold rounded-md cursor-pointer"
              >
                Attach / Replace File
              </button>
            )}
            {previewDoc && !previewMissingFile && (
              <button
                type="button"
                onClick={() => handleDownload(previewDoc)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-blue-700 hover:bg-blue-600 text-white text-xs font-semibold rounded-md cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download File</span>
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
    </div>
  );
}
