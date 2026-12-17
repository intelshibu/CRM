import React, { useMemo, useState } from 'react';
import { FileDown, FileSpreadsheet, Lock, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import {
  createWorkOrder,
  deleteWorkOrder,
  updateWorkOrder,
} from '../lib/firestoreService';
import { exportWorkOrdersAndPosExcel } from '../lib/excelExport';
import { formatCurrency, todayIsoDate } from '../lib/format';
import { exportWorkOrdersAndPosPdf } from '../lib/pdfExport';
import { BLUEPRINT_LIMITS } from '../lib/validation';
import type {
  CurrencyCode,
  WorkOrder,
  WorkOrderStatus,
  WorkspaceProfile,
} from '../types/domain';
import { Modal } from './Modal';

interface WorkOrdersViewProps {
  uid: string;
  workspace: WorkspaceProfile | null;
  workOrders: WorkOrder[];
}

export function WorkOrdersView({
  uid,
  workspace,
  workOrders,
}: WorkOrdersViewProps) {
  const currency: CurrencyCode = workspace?.currencyCode ?? 'INR';
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');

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
  });
  const [woSaving, setWoSaving] = useState(false);
  const [woError, setWoError] = useState<string | null>(null);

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
          w.clientName.toLowerCase().includes(q)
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
    });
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
    });
    setWoError(null);
    setWoModalOpen(true);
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
        await updateWorkOrder(editingWo.id, {
          workOrderDate: woForm.workOrderDate,
          poNumber: woForm.poNumber,
          poDate: woForm.poDate,
          title: woForm.title,
          clientName: woForm.clientName,
          contractValue: Number(woForm.contractValue || 0),
          startDate: woForm.startDate,
          targetDate: woForm.targetDate,
          status: woForm.status,
          notes: woForm.notes,
        });
      } else {
        await createWorkOrder(uid, {
          workOrderNo: woForm.workOrderNo,
          workOrderDate: woForm.workOrderDate,
          poNumber: woForm.poNumber,
          poDate: woForm.poDate,
          title: woForm.title,
          clientName: woForm.clientName,
          contractValue: Number(woForm.contractValue || 0),
          startDate: woForm.startDate,
          targetDate: woForm.targetDate,
          status: woForm.status,
          notes: woForm.notes,
        });
      }
      setWoModalOpen(false);
    } catch (err) {
      setWoError(err instanceof Error ? err.message : 'Failed to save work order.');
    } finally {
      setWoSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search WO No, P.O. No, title, client..."
              className="pl-9 pr-3 py-1.5 text-sm border border-slate-200 rounded-md bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700 w-68"
            />
          </div>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filter by status"
            className="px-3 py-1.5 text-sm border border-slate-200 rounded-md bg-white text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
          >
            <option value="ALL">All Statuses</option>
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
          <button
            type="button"
            onClick={openNewWo}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-blue-700 hover:bg-blue-600 text-white text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Work Order</span>
          </button>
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
                <th className="py-3 px-4 whitespace-nowrap">Timeline</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Contract Value</th>
                <th className="py-3 px-4 whitespace-nowrap">Status</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {filteredWos.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 px-4 text-center text-slate-500">
                    No work orders match the current view. Click &ldquo;New Work Order&rdquo; to create one.
                  </td>
                </tr>
              ) : (
                filteredWos.map((wo) => {
                  const isTerminal = wo.status === 'Completed' || wo.status === 'Cancelled';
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
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-slate-600 whitespace-nowrap tabular-nums">
                        {wo.startDate} → {wo.targetDate}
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
                            onClick={() => deleteWorkOrder(wo.id)}
                            className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded transition-colors cursor-pointer"
                            title="Delete Work Order"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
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
            <input
              type="text"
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

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Start Date *</label>
              <input
                type="date"
                required
                value={woForm.startDate}
                onChange={(e) => setWoForm({ ...woForm, startDate: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Target Completion *</label>
              <input
                type="date"
                required
                value={woForm.targetDate}
                onChange={(e) => setWoForm({ ...woForm, targetDate: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
          </div>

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
              className="px-4 py-2 bg-blue-700 hover:bg-blue-600 disabled:opacity-60 text-white text-xs font-semibold rounded-md cursor-pointer"
            >
              {woSaving ? 'Saving...' : editingWo ? 'Save Changes' : 'Create Work Order'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
