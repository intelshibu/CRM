import React, { useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import { upsertWorkspaceProfile } from '../lib/firestoreService';
import { BLUEPRINT_LIMITS } from '../lib/validation';
import type { CurrencyCode, WorkspaceProfile } from '../types/domain';

interface SettingsViewProps {
  uid: string;
  workspace: WorkspaceProfile | null;
}

export function SettingsView({ uid, workspace }: SettingsViewProps) {
  const [companyName, setCompanyName] = useState(workspace?.companyName ?? 'Shiv Enterprise ERP');
  const [companyAddress, setCompanyAddress] = useState(workspace?.companyAddress ?? '');
  const [currencyCode, setCurrencyCode] = useState<CurrencyCode>(workspace?.currencyCode ?? 'INR');
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    if (workspace) {
      setCompanyName(workspace.companyName);
      setCompanyAddress(workspace.companyAddress);
      setCurrencyCode(workspace.currencyCode);
    }
  }, [workspace]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedNotice(false);
    try {
      await upsertWorkspaceProfile(uid, Boolean(workspace), {
        companyName,
        companyAddress,
        currencyCode,
        seeded: workspace?.seeded ?? false,
      });
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 3000);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-2xl bg-white border border-slate-200 rounded-lg p-6 space-y-6">
      <div>
        <h2 className="text-base font-semibold text-slate-900">Workspace & PDF Report Header</h2>
        <p className="text-xs text-slate-500 mt-1">
          Configure your organization name, address, and currency displayed across tables and generated PDF statements.
        </p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Company / Organization Name *</label>
          <input
            type="text"
            required
            maxLength={BLUEPRINT_LIMITS.WorkspaceProfile.companyName.maxLength}
            value={companyName}
            onChange={(e) => setCompanyName(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Registered Address (for PDF Header)</label>
          <textarea
            rows={2}
            maxLength={BLUEPRINT_LIMITS.WorkspaceProfile.companyAddress.maxLength}
            value={companyAddress}
            onChange={(e) => setCompanyAddress(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Display & Ledger Currency</label>
          <select
            value={currencyCode}
            onChange={(e) => setCurrencyCode(e.target.value as CurrencyCode)}
            className="w-full sm:w-48 px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
          >
            <option value="INR">INR (Indian Rupee)</option>
            <option value="USD">USD (US Dollar)</option>
            <option value="EUR">EUR (Euro)</option>
            <option value="GBP">GBP (British Pound)</option>
          </select>
        </div>

        <div className="flex items-center gap-3 pt-2">
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 bg-blue-700 hover:bg-blue-600 disabled:opacity-60 text-white text-xs font-semibold rounded-md cursor-pointer"
          >
            {saving ? 'Saving...' : 'Save Settings'}
          </button>
          {savedNotice && (
            <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
              <Check className="w-3.5 h-3.5" />
              Settings saved
            </span>
          )}
        </div>
      </form>
    </div>
  );
}
