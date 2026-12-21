import React, { useEffect, useState } from 'react';
import { Check, Copy, Lock, QrCode, ShieldAlert, ShieldCheck, Smartphone } from 'lucide-react';
import {
  begin2faSetup,
  changeMariaPassword,
  confirm2faSetup,
  disable2fa,
  get2faStatus,
} from '../lib/authSession';
import { IS_MARIADB_MODE } from '../lib/backendConfig';
import { upsertWorkspaceProfile } from '../lib/firestoreService';
import { formatSecretForDisplay, generateQrDataUrl } from '../lib/totpClient';
import { BLUEPRINT_LIMITS } from '../lib/validation';
import type { CurrencyCode, WorkspaceProfile } from '../types/domain';

interface SettingsViewProps {
  uid: string;
  userEmail: string | null;
  emailVerified: boolean;
  workspace: WorkspaceProfile | null;
}

export function SettingsView({ uid, userEmail, emailVerified, workspace }: SettingsViewProps) {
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

  // Two-Factor Authentication (Google Authenticator)
  const [twoFactorLoading, setTwoFactorLoading] = useState(true);
  const [twoFactorEnabled, setTwoFactorEnabled] = useState(false);
  const [setupSecret, setSetupSecret] = useState<string | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [setupCode, setSetupCode] = useState('');
  const [startingSetup, setStartingSetup] = useState(false);
  const [confirmingSetup, setConfirmingSetup] = useState(false);
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [showDisableForm, setShowDisableForm] = useState(false);
  const [disablePassword, setDisablePassword] = useState('');
  const [disableCode, setDisableCode] = useState('');
  const [disabling2fa, setDisabling2fa] = useState(false);
  const [twoFactorError, setTwoFactorError] = useState<string | null>(null);
  const [twoFactorNotice, setTwoFactorNotice] = useState<string | null>(null);

  useEffect(() => {
    if (workspace) {
      setCompanyName(workspace.companyName);
      setCompanyAddress(workspace.companyAddress);
      setCurrencyCode(workspace.currencyCode);
    }
  }, [workspace]);

  useEffect(() => {
    let active = true;
    setTwoFactorLoading(true);
    get2faStatus()
      .then((res) => {
        if (active) {
          setTwoFactorEnabled(res.enabled);
        }
      })
      .catch(() => {
        // Ignore probe errors; user sees actionable errors when interacting
      })
      .finally(() => {
        if (active) setTwoFactorLoading(false);
      });
    return () => {
      active = false;
    };
  }, [uid]);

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

  const handleStart2faSetup = async () => {
    setTwoFactorError(null);
    setTwoFactorNotice(null);
    setStartingSetup(true);
    try {
      const { secret, otpauthUrl } = await begin2faSetup(userEmail || undefined);
      const dataUrl = await generateQrDataUrl(otpauthUrl);
      setSetupSecret(secret);
      setQrDataUrl(dataUrl);
      setSetupCode('');
      setCopiedSecret(false);
    } catch (err) {
      setTwoFactorError(
        err instanceof Error ? err.message : 'Unable to generate Google Authenticator QR code.',
      );
    } finally {
      setStartingSetup(false);
    }
  };

  const handleConfirm2faSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!setupSecret) return;
    setTwoFactorError(null);
    setTwoFactorNotice(null);

    const cleanedCode = setupCode.replace(/\D+/g, '').slice(0, 6);
    if (cleanedCode.length !== 6) {
      setTwoFactorError('Enter the 6-digit code shown in Google Authenticator.');
      return;
    }

    setConfirmingSetup(true);
    try {
      await confirm2faSetup(setupSecret, cleanedCode);
      setTwoFactorEnabled(true);
      setSetupSecret(null);
      setQrDataUrl(null);
      setSetupCode('');
      setTwoFactorNotice(
        'Google Authenticator two-factor authentication is now enabled for your account.',
      );
    } catch (err) {
      setTwoFactorError(
        err instanceof Error ? err.message : 'Unable to verify Google Authenticator code.',
      );
    } finally {
      setConfirmingSetup(false);
    }
  };

  const handleCopySecret = async () => {
    if (!setupSecret) return;
    try {
      await navigator.clipboard.writeText(setupSecret);
      setCopiedSecret(true);
      setTimeout(() => setCopiedSecret(false), 2500);
    } catch {
      // Clipboard API may be blocked in restricted contexts; user can copy from displayed text
    }
  };

  const handleDisable2fa = async (e: React.FormEvent) => {
    e.preventDefault();
    setTwoFactorError(null);
    setTwoFactorNotice(null);

    if (!disablePassword) {
      setTwoFactorError('Please enter your current login password.');
      return;
    }
    const cleanedCode = disableCode.replace(/\D+/g, '').slice(0, 6);
    if (cleanedCode.length !== 6) {
      setTwoFactorError('Please enter the current 6-digit code from Google Authenticator.');
      return;
    }

    setDisabling2fa(true);
    try {
      await disable2fa(disablePassword, cleanedCode);
      setTwoFactorEnabled(false);
      setShowDisableForm(false);
      setDisablePassword('');
      setDisableCode('');
      setTwoFactorNotice('Google Authenticator two-factor authentication has been turned off.');
    } catch (err) {
      setTwoFactorError(err instanceof Error ? err.message : 'Unable to disable 2FA.');
    } finally {
      setDisabling2fa(false);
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

      {/* Two-Factor Authentication (Google Authenticator) */}
      <div className="max-w-2xl bg-white border border-slate-200 rounded-lg p-6 space-y-5">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="p-2 rounded-md bg-slate-100 text-slate-700 shrink-0">
              <QrCode className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Two-Factor Authentication (Google Authenticator)
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                Require a 6-digit verification code from Google Authenticator every time you sign in to{' '}
                {userEmail || 'your account'}.
              </p>
            </div>
          </div>
          {!twoFactorLoading && (
            <span
              className={`px-2.5 py-1 rounded text-[11px] font-semibold shrink-0 ${
                twoFactorEnabled
                  ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                  : 'bg-slate-100 text-slate-600 border border-slate-200'
              }`}
            >
              {twoFactorEnabled ? 'Enabled' : 'Disabled'}
            </span>
          )}
        </div>

        {twoFactorError && (
          <div className="p-3 rounded-md bg-red-50 border border-red-200 text-xs text-red-700 leading-relaxed">
            {twoFactorError}
          </div>
        )}
        {twoFactorNotice && (
          <div className="p-3 rounded-md bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center gap-2">
            <Check className="w-4 h-4 shrink-0" />
            <span>{twoFactorNotice}</span>
          </div>
        )}

        {!IS_MARIADB_MODE && !emailVerified && (
          <div className="p-3 rounded-md bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2">
            <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <span>
              Verify your email address using the banner above before enabling or changing two-factor authentication settings.
            </span>
          </div>
        )}

        {twoFactorLoading ? (
          <div className="text-xs text-slate-500 py-2">Checking two-factor authentication status...</div>
        ) : twoFactorEnabled ? (
          <div className="space-y-4">
            <div className="p-4 rounded-lg bg-emerald-50/70 border border-emerald-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5 text-xs text-emerald-950">
                <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold">Google Authenticator protection is active</div>
                  <div className="text-emerald-800 mt-0.5">
                    Sign-ins require both your password and a 6-digit authenticator code.
                  </div>
                </div>
              </div>
              {!showDisableForm && (
                <button
                  type="button"
                  disabled={!IS_MARIADB_MODE && !emailVerified}
                  onClick={() => {
                    setTwoFactorError(null);
                    setTwoFactorNotice(null);
                    setShowDisableForm(true);
                  }}
                  className="px-3.5 py-2 border border-red-200 bg-white hover:bg-red-50 disabled:opacity-50 text-red-700 text-xs font-semibold rounded-md cursor-pointer shrink-0"
                >
                  Disable 2FA
                </button>
              )}
            </div>

            {showDisableForm && (
              <form
                onSubmit={handleDisable2fa}
                className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-4"
              >
                <div className="text-xs font-semibold text-slate-800">
                  Confirm your identity to disable Google Authenticator
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label
                      htmlFor="disable-2fa-password"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      Current Password *
                    </label>
                    <input
                      id="disable-2fa-password"
                      type="password"
                      required
                      autoComplete="current-password"
                      value={disablePassword}
                      onChange={(e) => setDisablePassword(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="disable-2fa-code"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      6-Digit Authenticator Code *
                    </label>
                    <input
                      id="disable-2fa-code"
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      required
                      maxLength={6}
                      placeholder="000000"
                      value={disableCode}
                      onChange={(e) => setDisableCode(e.target.value.replace(/\D+/g, '').slice(0, 6))}
                      className="w-full px-3 py-2 text-sm font-mono tracking-widest bg-white border border-slate-300 rounded-md"
                    />
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <button
                    type="submit"
                    disabled={disabling2fa}
                    className="px-4 py-2 bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white text-xs font-semibold rounded-md cursor-pointer"
                  >
                    {disabling2fa ? 'Disabling...' : 'Confirm Disable 2FA'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowDisableForm(false);
                      setDisablePassword('');
                      setDisableCode('');
                      setTwoFactorError(null);
                    }}
                    className="px-3 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            )}
          </div>
        ) : setupSecret && qrDataUrl ? (
          <div className="p-5 rounded-lg bg-slate-50 border border-slate-200 space-y-5">
            <div className="grid grid-cols-1 md:grid-cols-[auto_1fr] gap-6 items-start">
              <div className="bg-white p-3 rounded-lg border border-slate-200 shadow-xs inline-flex flex-col items-center gap-2 mx-auto md:mx-0">
                <img
                  src={qrDataUrl}
                  alt="Google Authenticator 2FA QR Code"
                  className="w-44 h-44 block"
                />
                <span className="text-[11px] font-medium text-slate-500">
                  Scan in Google Authenticator
                </span>
              </div>

              <div className="space-y-4">
                <div className="space-y-1.5 text-xs text-slate-700">
                  <div className="font-semibold text-slate-900 flex items-center gap-1.5">
                    <Smartphone className="w-3.5 h-3.5 text-blue-700" />
                    Step 1: Scan the QR code
                  </div>
                  <p className="text-slate-600 leading-relaxed">
                    Open the <strong>Google Authenticator</strong> app on your phone, tap{' '}
                    <strong>+</strong>, and choose <strong>Scan a QR code</strong>.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <div className="text-[11px] font-medium text-slate-500">
                    Can&apos;t scan? Enter this setup key manually:
                  </div>
                  <div className="flex items-center gap-2">
                    <code className="flex-1 px-3 py-1.5 bg-white border border-slate-200 rounded text-xs font-mono text-slate-800 select-all break-all">
                      {formatSecretForDisplay(setupSecret)}
                    </code>
                    <button
                      type="button"
                      onClick={() => void handleCopySecret()}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-white hover:bg-slate-100 border border-slate-300 rounded text-xs font-medium text-slate-700 cursor-pointer shrink-0"
                    >
                      {copiedSecret ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-700" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>Copy</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                <form onSubmit={handleConfirm2faSetup} className="space-y-3 pt-1">
                  <div>
                    <label
                      htmlFor="setup-totp-code"
                      className="block text-xs font-semibold text-slate-900 mb-1"
                    >
                      Step 2: Enter the 6-digit code to activate *
                    </label>
                    <input
                      id="setup-totp-code"
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      required
                      maxLength={6}
                      placeholder="000000"
                      value={setupCode}
                      onChange={(e) => setSetupCode(e.target.value.replace(/\D+/g, '').slice(0, 6))}
                      className="w-full sm:w-52 px-3 py-2 text-center font-mono text-base tracking-[0.3em] bg-white border border-slate-300 rounded-md"
                    />
                  </div>
                  <div className="flex items-center gap-3">
                    <button
                      type="submit"
                      disabled={confirmingSetup || setupCode.length < 6}
                      className="px-4 py-2 bg-blue-700 hover:bg-blue-600 disabled:opacity-60 text-white text-xs font-semibold rounded-md cursor-pointer"
                    >
                      {confirmingSetup ? 'Verifying...' : 'Verify & Enable 2FA'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSetupSecret(null);
                        setQrDataUrl(null);
                        setSetupCode('');
                        setTwoFactorError(null);
                      }}
                      className="px-3 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              </div>
            </div>
          </div>
        ) : (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-1">
            <p className="text-xs text-slate-600 leading-relaxed">
              Add an extra layer of protection to your financial records by linking Google Authenticator with a QR code.
            </p>
            <button
              type="button"
              disabled={startingSetup || (!IS_MARIADB_MODE && !emailVerified)}
              onClick={() => void handleStart2faSetup()}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold rounded-md cursor-pointer whitespace-nowrap shrink-0"
            >
              <QrCode className="w-3.5 h-3.5" />
              <span>{startingSetup ? 'Generating QR...' : 'Enable Google Authenticator'}</span>
            </button>
          </div>
        )}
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
