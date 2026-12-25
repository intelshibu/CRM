import React, { useMemo, useState } from 'react';
import { FileDown, FileSpreadsheet, Minus, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import {
  adjustInventoryQuantity,
  createInventoryItem,
  deleteInventoryItem,
  updateInventoryItem,
} from '../lib/firestoreService';
import { exportInventoryExcel } from '../lib/excelExport';
import { formatCurrency, formatNumber, todayIsoDate } from '../lib/format';
import { exportInventoryPdf } from '../lib/pdfExport';
import { BLUEPRINT_LIMITS } from '../lib/validation';
import type { WorkspaceMember } from '../types/domain';
import type { CurrencyCode, InventoryItem, WorkOrder, WorkspaceProfile } from '../types/domain';
import { Modal } from './Modal';
import {
  AssignOperatorsModal,
  OperatorBadges,
  OperatorMultiSelect,
  type AssignOperatorsTarget,
} from './OperatorMultiSelect';

interface InventoryViewProps {
  uid: string;
  workspace: WorkspaceProfile | null;
  inventoryItems: InventoryItem[];
  workOrders: WorkOrder[];
  operators?: WorkspaceMember[];
  operatorsLoading?: boolean;
  readOnly?: boolean;
}

export function InventoryView({
  uid,
  workspace,
  inventoryItems,
  workOrders,
  operators = [],
  operatorsLoading = false,
  readOnly = false,
}: InventoryViewProps) {
  const currency: CurrencyCode = workspace?.currencyCode ?? 'INR';
  const [search, setSearch] = useState('');
  const [stockFilter, setStockFilter] = useState<'ALL' | 'LOW'>('ALL');
  const [assignTarget, setAssignTarget] = useState<AssignOperatorsTarget | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<InventoryItem | null>(null);
  const [form, setForm] = useState({
    sku: '',
    name: '',
    category: 'Cement & Concrete',
    unit: 'Bags',
    quantity: '',
    minThreshold: '',
    unitCost: '',
    workOrderNo: '',
    lastUpdatedDate: todayIsoDate(),
    operatorIds: [] as string[],
    operatorNames: [] as string[],
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [adjustItem, setAdjustItem] = useState<InventoryItem | null>(null);
  const [adjustDelta, setAdjustDelta] = useState('');
  const [adjustMode, setAdjustMode] = useState<'in' | 'out'>('in');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return inventoryItems
      .filter((item) => {
        if (stockFilter === 'LOW' && item.quantity > item.minThreshold) return false;
        if (!q) return true;
        return (
          item.sku.toLowerCase().includes(q) ||
          item.name.toLowerCase().includes(q) ||
          item.category.toLowerCase().includes(q) ||
          item.workOrderNo.toLowerCase().includes(q) ||
          (item.operatorNames ?? []).some((n) => n.toLowerCase().includes(q))
        );
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [inventoryItems, search, stockFilter]);

  const stats = useMemo(() => {
    const totalVal = filtered.reduce((s, i) => s + i.quantity * i.unitCost, 0);
    const lowCount = filtered.filter((i) => i.quantity <= i.minThreshold).length;
    const outCount = filtered.filter((i) => i.quantity <= 0).length;
    return { totalVal, lowCount, outCount };
  }, [filtered]);

  const openCreate = () => {
    setEditing(null);
    setForm({
      sku: `MAT-${String(inventoryItems.length + 101)}`,
      name: '',
      category: 'Cement & Concrete',
      unit: 'Bags',
      quantity: '0',
      minThreshold: '25',
      unitCost: '0',
      workOrderNo: '',
      lastUpdatedDate: todayIsoDate(),
      operatorIds: [],
      operatorNames: [],
    });
    setError(null);
    setModalOpen(true);
  };

  const openEdit = (item: InventoryItem) => {
    setEditing(item);
    setForm({
      sku: item.sku,
      name: item.name,
      category: item.category,
      unit: item.unit,
      quantity: String(item.quantity),
      minThreshold: String(item.minThreshold),
      unitCost: String(item.unitCost),
      workOrderNo: item.workOrderNo || 'General Stock',
      lastUpdatedDate: item.lastUpdatedDate,
      operatorIds: Array.isArray(item.operatorIds) ? item.operatorIds : [],
      operatorNames: Array.isArray(item.operatorNames) ? item.operatorNames : [],
    });
    setError(null);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!form.sku.trim() || !form.name.trim()) {
      setError('SKU and Material Name are required.');
      return;
    }
    if (!form.workOrderNo.trim()) {
      setError('Client Name is required.');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        sku: form.sku,
        name: form.name,
        category: form.category,
        unit: form.unit,
        quantity: Number(form.quantity || 0),
        minThreshold: Number(form.minThreshold || 0),
        unitCost: Number(form.unitCost || 0),
        workOrderNo: form.workOrderNo === 'General Stock' ? '' : form.workOrderNo,
        lastUpdatedDate: form.lastUpdatedDate,
        operatorIds: form.operatorIds,
        operatorNames: form.operatorNames,
      };
      if (editing) {
        await updateInventoryItem(editing.id, payload);
      } else {
        await createInventoryItem(uid, payload);
      }
      setModalOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save inventory item.');
    } finally {
      setSaving(false);
    }
  };

  const handleAdjustSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustItem) return;
    const delta = Math.max(0, Number(adjustDelta || 0));
    const nextQty =
      adjustMode === 'in'
        ? adjustItem.quantity + delta
        : Math.max(0, adjustItem.quantity - delta);
    setSaving(true);
    try {
      await adjustInventoryQuantity(adjustItem.id, nextQty);
      setAdjustItem(null);
      setAdjustDelta('');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Inventory Valuation</div>
          <div className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">
            {formatCurrency(stats.totalVal, currency)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Tracked Materials</div>
          <div className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">
            {filtered.length} SKUs
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Low / Out-of-Stock Alerts</div>
          <div
            className={`text-xl font-bold font-mono tabular-nums mt-1 ${
              stats.lowCount > 0 ? 'text-amber-700' : 'text-emerald-700'
            }`}
          >
            {stats.lowCount} Low ({stats.outCount} Out)
          </div>
        </div>
      </div>

      {/* Toolbar */}
      <div className="bg-white border border-slate-200 rounded-lg p-3.5 sm:p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 sm:gap-4 min-w-0">
        <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2.5 sm:gap-3 w-full lg:w-auto min-w-0">
          <div className="inline-flex items-center p-1 bg-slate-100 rounded-md w-full sm:w-auto overflow-x-auto">
            <button
              type="button"
              onClick={() => setStockFilter('ALL')}
              className={`flex-1 sm:flex-initial px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                stockFilter === 'ALL' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              All Stock ({inventoryItems.length})
            </button>
            <button
              type="button"
              onClick={() => setStockFilter('LOW')}
              className={`flex-1 sm:flex-initial px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                stockFilter === 'LOW' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              Low Stock Only
            </button>
          </div>

          <div className="relative w-full sm:w-64 min-w-0">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search SKU, material, category..."
              className="w-full pl-9 pr-3 py-2 sm:py-1.5 text-sm border border-slate-200 rounded-md min-w-0"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => exportInventoryExcel(workspace, filtered)}
            disabled={filtered.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 text-slate-700 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
            <span>Export Excel</span>
          </button>
          <button
            type="button"
            onClick={() => exportInventoryPdf(workspace, filtered)}
            disabled={filtered.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 text-slate-700 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap"
          >
            <FileDown className="w-3.5 h-3.5" />
            <span>Export PDF</span>
          </button>
          {!readOnly && (
            <button
              type="button"
              onClick={openCreate}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-black hover:bg-red-600 text-white text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Material</span>
            </button>
          )}
        </div>
      </div>

      {/* Inventory Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                <th className="py-3 px-4 whitespace-nowrap">SKU</th>
                <th className="py-3 px-4">Material & Category</th>
                <th className="py-3 px-4 whitespace-nowrap">Work Order</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">On Hand</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Min Level</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Unit Cost</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Stock Value</th>
                <th className="py-3 px-4 whitespace-nowrap">Condition</th>
                {!readOnly && <th className="py-3 px-4 text-right whitespace-nowrap">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={readOnly ? 8 : 9} className="py-12 px-4 text-center text-slate-500">
                    No inventory items found.
                  </td>
                </tr>
              ) : (
                filtered.map((item) => {
                  const isOut = item.quantity <= 0;
                  const isLow = item.quantity <= item.minThreshold;
                  return (
                    <tr key={item.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3 px-4 font-mono text-xs font-semibold text-slate-900 whitespace-nowrap">
                        {item.sku}
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-900">{item.name}</div>
                        <div className="text-xs text-slate-500">
                          {item.category} · Updated {item.lastUpdatedDate}
                        </div>
                        <div className="mt-1">
                          <OperatorBadges
                            names={item.operatorNames}
                            canEdit={!readOnly}
                            onClick={() =>
                              setAssignTarget({
                                collection: 'inventory',
                                id: item.id,
                                label: item.sku || item.name,
                                operatorIds: item.operatorIds,
                                operatorNames: item.operatorNames,
                              })
                            }
                          />
                        </div>
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-blue-700 whitespace-nowrap">
                        {item.workOrderNo || 'General Stock'}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                        {formatNumber(item.quantity)} {item.unit}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-500 whitespace-nowrap">
                        {formatNumber(item.minThreshold)} {item.unit}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {formatCurrency(item.unitCost, currency)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-medium text-slate-900 whitespace-nowrap">
                        {formatCurrency(item.quantity * item.unitCost, currency)}
                      </td>
                      <td className="py-3 px-4 text-xs whitespace-nowrap">
                        <span
                          className={`font-medium ${
                            isOut ? 'text-red-700' : isLow ? 'text-amber-700' : 'text-emerald-700'
                          }`}
                        >
                          {isOut ? 'Out of Stock' : isLow ? 'Low Stock' : 'Nominal'}
                        </span>
                      </td>
                      {!readOnly && (
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                setAdjustItem(item);
                                setAdjustMode('in');
                                setAdjustDelta('');
                              }}
                              className="p-1.5 text-emerald-700 hover:bg-emerald-50 rounded cursor-pointer"
                              title="Stock In"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setAdjustItem(item);
                                setAdjustMode('out');
                                setAdjustDelta('');
                              }}
                              className="p-1.5 text-amber-700 hover:bg-amber-50 rounded cursor-pointer"
                              title="Stock Out"
                            >
                              <Minus className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => openEdit(item)}
                              className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded cursor-pointer"
                              title="Edit item"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => deleteInventoryItem(item.id)}
                              className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded cursor-pointer"
                              title="Delete item"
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

      {/* Add / Edit Inventory Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? `Edit ${editing.sku}` : 'Add Inventory Material'}
      >
        <form onSubmit={handleSave} className="space-y-4">
          {error && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
              {error}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">SKU *</label>
              <input
                type="text"
                required
                maxLength={BLUEPRINT_LIMITS.InventoryItem.sku.maxLength}
                value={form.sku}
                onChange={(e) => setForm({ ...form, sku: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Category *</label>
              <input
                type="text"
                required
                maxLength={BLUEPRINT_LIMITS.InventoryItem.category.maxLength}
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Material Name *</label>
            <input
              type="text"
              required
              maxLength={BLUEPRINT_LIMITS.InventoryItem.name.maxLength}
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Unit *</label>
              <input
                type="text"
                required
                maxLength={BLUEPRINT_LIMITS.InventoryItem.unit.maxLength}
                value={form.unit}
                onChange={(e) => setForm({ ...form, unit: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Current Qty *</label>
              <input
                type="number"
                min="0"
                step="0.01"
                required
                value={form.quantity}
                onChange={(e) => setForm({ ...form, quantity: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Min Threshold *</label>
              <input
                type="number"
                min="0"
                step="0.01"
                required
                value={form.minThreshold}
                onChange={(e) => setForm({ ...form, minThreshold: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Unit Cost *</label>
              <input
                type="number"
                min="0"
                step="0.01"
                required
                value={form.unitCost}
                onChange={(e) => setForm({ ...form, unitCost: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label
                htmlFor="inv-client-name"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                Client Name *
              </label>
              <select
                id="inv-client-name"
                required
                value={form.workOrderNo}
                onChange={(e) => setForm({ ...form, workOrderNo: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="">Select Client Name</option>
                <option value="General Stock">General Stock</option>
                {workOrders.map((w) => (
                  <option key={w.id} value={w.workOrderNo}>
                    {w.clientName || w.title}
                  </option>
                ))}
                {form.workOrderNo &&
                  form.workOrderNo !== 'General Stock' &&
                  !workOrders.some((w) => w.workOrderNo === form.workOrderNo) && (
                    <option value={form.workOrderNo}>{form.workOrderNo}</option>
                  )}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Updated Date *</label>
              <input
                type="date"
                required
                value={form.lastUpdatedDate}
                onChange={(e) => setForm({ ...form, lastUpdatedDate: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <OperatorMultiSelect
            operators={operators}
            selectedIds={form.operatorIds}
            onChange={(operatorIds, operatorNames) =>
              setForm((prev) => ({ ...prev, operatorIds, operatorNames }))
            }
            loading={operatorsLoading}
            disabled={saving}
          />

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
              {saving ? 'Saving...' : 'Save Material'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Quick Stock Adjustment Modal */}
      <Modal
        open={Boolean(adjustItem)}
        onClose={() => setAdjustItem(null)}
        title={`${adjustMode === 'in' ? 'Stock In' : 'Stock Out'} — ${adjustItem?.name ?? ''}`}
        subtitle={`Current On Hand: ${adjustItem ? `${formatNumber(adjustItem.quantity)} ${adjustItem.unit}` : ''}`}
        maxWidth="max-w-md"
      >
        <form onSubmit={handleAdjustSubmit} className="space-y-4">
          <div className="inline-flex items-center p-1 bg-slate-100 rounded-md">
            <button
              type="button"
              onClick={() => setAdjustMode('in')}
              className={`px-3 py-1.5 text-xs font-medium rounded cursor-pointer ${
                adjustMode === 'in' ? 'bg-white text-emerald-700 shadow-xs' : 'text-slate-600'
              }`}
            >
              + Stock In (Receive)
            </button>
            <button
              type="button"
              onClick={() => setAdjustMode('out')}
              className={`px-3 py-1.5 text-xs font-medium rounded cursor-pointer ${
                adjustMode === 'out' ? 'bg-white text-amber-700 shadow-xs' : 'text-slate-600'
              }`}
            >
              - Stock Out (Issue)
            </button>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Quantity ({adjustItem?.unit}) *
            </label>
            <input
              type="number"
              min="0.01"
              step="0.01"
              required
              autoFocus
              value={adjustDelta}
              onChange={(e) => setAdjustDelta(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setAdjustItem(null)}
              className="px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-semibold rounded-md cursor-pointer"
            >
              {saving ? 'Updating...' : 'Apply Adjustment'}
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
