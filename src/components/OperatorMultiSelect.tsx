import React, { useEffect, useState } from 'react';
import { Check, UserCheck, Users } from 'lucide-react';
import type { WorkspaceMember } from '../types/domain';
import { updateRecordOperators, type OperatorCollectionApiKey } from '../lib/firestoreService';
import { Modal } from './Modal';

export interface OperatorMultiSelectProps {
  operators: WorkspaceMember[];
  selectedIds: string[];
  onChange: (ids: string[], names: string[]) => void;
  loading?: boolean;
  error?: string | null;
  label?: string;
  helperText?: string;
  compact?: boolean;
  disabled?: boolean;
}

export function getOperatorDisplayName(member: WorkspaceMember): string {
  return (member.name || member.email || 'Operator').trim();
}

export function resolveOperatorSelection(
  operators: WorkspaceMember[],
  ids: string[],
  fallbackNames: string[] = [],
): { operatorIds: string[]; operatorNames: string[] } {
  const uniqueIds: string[] = [];
  const names: string[] = [];
  const seen = new Set<string>();
  const byId = new Map(operators.map((op) => [op.id, op]));

  for (let i = 0; i < ids.length; i += 1) {
    const id = String(ids[i] ?? '').trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    uniqueIds.push(id);
    const member = byId.get(id);
    const label = member
      ? getOperatorDisplayName(member)
      : String(fallbackNames[i] ?? '').trim();
    if (label && !names.includes(label)) {
      names.push(label);
    }
  }
  return { operatorIds: uniqueIds, operatorNames: names };
}

export function OperatorMultiSelect({
  operators,
  selectedIds,
  onChange,
  loading = false,
  error = null,
  label = 'Assign Operators (Optional)',
  helperText = 'Selected operators can see this record. Leave empty to follow default client access.',
  compact = false,
  disabled = false,
}: OperatorMultiSelectProps) {
  const selectedSet = new Set(selectedIds);

  const toggle = (op: WorkspaceMember) => {
    if (disabled) return;
    const next = new Set(selectedIds);
    if (next.has(op.id)) {
      next.delete(op.id);
    } else {
      next.add(op.id);
    }
    const nextIds = Array.from(next);
    const resolved = resolveOperatorSelection(operators, nextIds);
    onChange(resolved.operatorIds, resolved.operatorNames);
  };

  const handleSelectAll = () => {
    if (disabled) return;
    const allIds = operators.map((op) => op.id);
    const resolved = resolveOperatorSelection(operators, allIds);
    onChange(resolved.operatorIds, resolved.operatorNames);
  };

  const handleClear = () => {
    if (disabled) return;
    onChange([], []);
  };

  return (
    <div className={compact ? 'space-y-1.5' : 'space-y-2'}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
          <Users className="w-3.5 h-3.5 text-slate-500" />
          <span>{label}</span>
          {selectedIds.length > 0 && (
            <span className="text-[11px] font-mono text-slate-500">
              ({selectedIds.length} selected)
            </span>
          )}
        </label>
        {operators.length > 0 && !disabled && (
          <div className="flex items-center gap-2 text-[11px]">
            <button
              type="button"
              onClick={handleSelectAll}
              className="font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              Select all
            </button>
            {selectedIds.length > 0 && (
              <button
                type="button"
                onClick={handleClear}
                className="font-medium text-red-600 hover:text-red-700 cursor-pointer"
              >
                Clear
              </button>
            )}
          </div>
        )}
      </div>

      {loading ? (
        <div className="px-3 py-2 text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-md">
          Loading operators...
        </div>
      ) : error ? (
        <div className="px-3 py-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded-md">
          {error}
        </div>
      ) : operators.length === 0 ? (
        <div className="px-3 py-2 text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-md">
          No operator accounts found. Create operators in Settings.
        </div>
      ) : (
        <div className="flex flex-wrap gap-1.5 p-2 bg-slate-50 border border-slate-200 rounded-md max-h-36 overflow-y-auto">
          {operators.map((op) => {
            const active = selectedSet.has(op.id);
            const name = getOperatorDisplayName(op);
            return (
              <button
                key={op.id}
                type="button"
                disabled={disabled}
                onClick={() => toggle(op)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border transition-colors cursor-pointer disabled:opacity-50 ${
                  active
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-300 hover:border-slate-400 hover:bg-slate-100'
                }`}
              >
                <span
                  className={`inline-flex items-center justify-center w-3.5 h-3.5 rounded-sm border ${
                    active
                      ? 'bg-white text-slate-900 border-white'
                      : 'border-slate-300 bg-white'
                  }`}
                >
                  {active && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                </span>
                <span className="truncate max-w-[160px]">{name}</span>
              </button>
            );
          })}
        </div>
      )}

      {helperText && <p className="text-[11px] text-slate-500">{helperText}</p>}
    </div>
  );
}

export function OperatorBadges({
  names,
  onClick,
  canEdit = false,
}: {
  names?: string[];
  onClick?: () => void;
  canEdit?: boolean;
}) {
  const list = Array.isArray(names) ? names.filter((n) => String(n ?? '').trim().length > 0) : [];
  if (list.length === 0) {
    if (canEdit && onClick) {
      return (
        <button
          type="button"
          onClick={onClick}
          className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-slate-700 underline decoration-dotted cursor-pointer"
          title="Assign operators"
        >
          <UserCheck className="w-3 h-3" />
          Assign
        </button>
      );
    }
    return <span className="text-[11px] text-slate-400">All (default)</span>;
  }

  const content = (
    <span className="inline-flex flex-wrap gap-1 items-center">
      {list.slice(0, 3).map((name) => (
        <span
          key={name}
          className="inline-flex items-center px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-[10px] font-medium text-slate-700"
        >
          {name}
        </span>
      ))}
      {list.length > 3 && (
        <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-slate-100 text-[10px] font-mono text-slate-600">
          +{list.length - 3}
        </span>
      )}
    </span>
  );

  if (canEdit && onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="text-left hover:opacity-80 transition-opacity cursor-pointer"
        title={`Assigned to: ${list.join(', ')}. Click to edit.`}
      >
        {content}
      </button>
    );
  }
  return <div title={`Assigned to: ${list.join(', ')}`}>{content}</div>;
}

export interface AssignOperatorsTarget {
  collection: OperatorCollectionApiKey;
  id: string;
  label: string;
  operatorIds?: string[];
  operatorNames?: string[];
}

export function AssignOperatorsModal({
  target,
  operators,
  loading = false,
  onClose,
}: {
  target: AssignOperatorsTarget | null;
  operators: WorkspaceMember[];
  loading?: boolean;
  onClose: () => void;
}) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [selectedNames, setSelectedNames] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (target) {
      setSelectedIds(Array.isArray(target.operatorIds) ? target.operatorIds : []);
      setSelectedNames(Array.isArray(target.operatorNames) ? target.operatorNames : []);
      setError(null);
    }
  }, [target]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!target) return;
    setSaving(true);
    setError(null);
    try {
      const resolved = resolveOperatorSelection(operators, selectedIds, selectedNames);
      await updateRecordOperators(
        target.collection,
        target.id,
        resolved.operatorIds,
        resolved.operatorNames,
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update operator assignment.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={Boolean(target)}
      onClose={() => !saving && onClose()}
      title={target ? `Assign Operators — ${target.label}` : 'Assign Operators'}
      subtitle="Select one or more operators who can view this work record."
      maxWidth="max-w-lg"
    >
      <form onSubmit={(e) => void handleSave(e)} className="space-y-4">
        {error && (
          <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
            {error}
          </div>
        )}
        <OperatorMultiSelect
          operators={operators}
          selectedIds={selectedIds}
          onChange={(ids, names) => {
            setSelectedIds(ids);
            setSelectedNames(names);
          }}
          loading={loading}
          disabled={saving}
        />
        <div className="flex items-center justify-end gap-2 pt-2">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 bg-black hover:bg-red-600 disabled:opacity-60 text-white text-xs font-semibold rounded-md transition-colors cursor-pointer"
          >
            {saving ? 'Saving...' : 'Save Operators'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
