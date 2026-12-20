import React, { useEffect, useState } from 'react';
import { Check, Lock } from 'lucide-react';
import { changeMariaPassword } from '../lib/authSession';
import { IS_MARIADB_MODE } from '../lib/backendConfig';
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

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [changingPassword, setChangingPassword] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordSaved, setPasswordSaved] = useState(false);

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

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordError(null);
    setPasswordSaved(false);

    if (!currentPassword) {
      setPasswordError('Please enter your current password.');
      return;
    }
    if (newPassword.length < 8) {
      setPasswordError('New password must be at least 8 characters long.');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setPasswordError('New passwords do not match.');
      return;
    }

    setChangingPassword(true);
    try {
      await changeMariaPassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      setPasswordSaved(true);
      setTimeout(() => setPasswordSaved(false), 4000);
    } catch (err) {
      setPasswordError(err instanceof Error ? err.message : 'Unable to update password.');
    } finally {
      setChangingPassword(false);
    }
  };

  return (
    <div className="space-y-6">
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

      {IS_MARIADB_MODE && (
        <div className="max-w-2xl bg-white border border-slate-200 rounded-lg p-6 space-y-6">
          <div className="flex items-start gap-3">
            <div className="p-2 rounded-md bg-slate-100 text-slate-700 shrink-0">
              <Lock className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900">Account Security — Change Password</h2>
              <p className="text-xs text-slate-500 mt-1">
                Update your MariaDB VPS login password. Changing your password also invalidates any pending email reset links.
              </p>
            </div>
          </div>

          <form onSubmit={handleChangePassword} className="space-y-4">
            {passwordError && (
              <div className="p-3 rounded-md bg-red-50 border border-red-200 text-xs text-red-700">
                {passwordError}
              </div>
            )}

            <div>
              <label
                htmlFor="settings-current-password"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                Current Password *
              </label>
              <input
                id="settings-current-password"
                type="password"
                required
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label
                  htmlFor="settings-new-password"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  New Password * (min 8 chars)
                </label>
                <input
                  id="settings-new-password"
                  type="password"
                  required
                  minLength={8}
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>

              <div>
                <label
                  htmlFor="settings-confirm-password"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Confirm New Password *
                </label>
                <input
                  id="settings-confirm-password"
                  type="password"
                  required
                  minLength={8}
                  autoComplete="new-password"
                  value={confirmNewPassword}
                  onChange={(e) => setConfirmNewPassword(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
            </div>

            <div className="flex items-center gap-3 pt-2">
              <button
                type="submit"
                disabled={changingPassword}
                className="px-4 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-semibold rounded-md cursor-pointer"
              >
                {changingPassword ? 'Updating...' : 'Update Password'}
              </button>
              {passwordSaved && (
                <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                  <Check className="w-3.5 h-3.5" />
                  Password updated
                </span>
              )}
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

