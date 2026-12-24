import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Check,
  Copy,
  Lock,
  Pencil,
  QrCode,
  Search,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import {
  begin2faSetup,
  changeMariaPassword,
  confirm2faSetup,
  createWorkspaceMember,
  deleteWorkspaceMember,
  disable2fa,
  get2faStatus,
  listWorkspaceMembers,
  updateWorkspaceMember,
  type AppUser,
} from '../lib/authSession';
import { IS_MARIADB_MODE } from '../lib/backendConfig';
import {
  normalizeAllowedBorrowers,
  normalizeAllowedClients,
} from '../lib/clientAccess';
import { getUserInitials, processProfilePictureFile } from '../lib/avatarImage';
import { updateWorkspaceOwnerPhoto, upsertWorkspaceProfile } from '../lib/firestoreService';
import { formatSecretForDisplay, generateQrDataUrl } from '../lib/totpClient';
import { BLUEPRINT_LIMITS } from '../lib/validation';
import type {
  CurrencyCode,
  Loan,
  LoanExpense,
  UserRole,
  WorkOrder,
  WorkspaceMember,
  WorkspaceProfile,
} from '../types/domain';
import { Modal } from './Modal';

interface SettingsViewProps {
  user: AppUser;
  workspace: WorkspaceProfile | null;
  workOrders: WorkOrder[];
  loans: Loan[];
  loanExpenses: LoanExpense[];
}

export function SettingsView({
  user,
  workspace,
  workOrders,
  loans,
  loanExpenses,
}: SettingsViewProps) {
  const uid = user.workspaceOwnerId || user.uid;
  const userEmail = user.email;
  const emailVerified = user.emailVerified;
  const isAdmin = user.role === 'Administrator';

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

  // Workspace Users & Role Permissions
  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [membersLoading, setMembersLoading] = useState(true);
  const [membersError, setMembersError] = useState<string | null>(null);
  const [membersNotice, setMembersNotice] = useState<string | null>(null);
  const [userModalOpen, setUserModalOpen] = useState(false);
  const [editingMember, setEditingMember] = useState<WorkspaceMember | null>(null);
  const [userForm, setUserForm] = useState({
    name: '',
    email: '',
    phone: '',
    address: '',
    role: 'Operator' as UserRole,
    allowedClients: [] as string[],
    allowedBorrowers: [] as string[],
    photoDataUrl: '',
    password: '',
  });
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const [photoProcessing, setPhotoProcessing] = useState(false);
  const [clientSearch, setClientSearch] = useState('');
  const [borrowerSearch, setBorrowerSearch] = useState('');
  const [userSaving, setUserSaving] = useState(false);
  const [userFormError, setUserFormError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<WorkspaceMember | null>(null);
  const [deletingMember, setDeletingMember] = useState(false);

  const clientOptions = useMemo(() => {
    const map = new Map<string, { name: string; projectCount: number }>();
    for (const wo of workOrders) {
      const name = String(wo.clientName ?? '').trim();
      if (!name) continue;
      const key = name.toLowerCase();
      const existing = map.get(key);
      if (existing) {
        existing.projectCount += 1;
      } else {
        map.set(key, { name, projectCount: 1 });
      }
    }
    for (const assigned of userForm.allowedClients) {
      const name = assigned.trim();
      if (!name) continue;
      const key = name.toLowerCase();
      if (!map.has(key)) {
        map.set(key, { name, projectCount: 0 });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [workOrders, userForm.allowedClients]);

  const filteredClientOptions = useMemo(() => {
    const q = clientSearch.trim().toLowerCase();
    if (!q) return clientOptions;
    return clientOptions.filter((c) => c.name.toLowerCase().includes(q));
  }, [clientOptions, clientSearch]);

  const toggleAllowedClient = (clientName: string) => {
    const key = clientName.trim().toLowerCase();
    setUserForm((prev) => {
      const exists = prev.allowedClients.some((c) => c.toLowerCase() === key);
      if (exists) {
        return {
          ...prev,
          allowedClients: prev.allowedClients.filter((c) => c.toLowerCase() !== key),
        };
      }
      if (prev.allowedClients.length >= BLUEPRINT_LIMITS.WorkspaceMember.maxAllowedClients) {
        return prev;
      }
      return {
        ...prev,
        allowedClients: [...prev.allowedClients, clientName.trim()],
      };
    });
  };

  const borrowerOptions = useMemo(() => {
    const map = new Map<string, { name: string; loanCount: number }>();
    for (const loan of loans) {
      const name = String(loan.borrowerName ?? '').trim();
      if (!name) continue;
      const key = name.toLowerCase();
      const existing = map.get(key);
      if (existing) {
        existing.loanCount += 1;
      } else {
        map.set(key, { name, loanCount: 1 });
      }
    }
    for (const le of loanExpenses) {
      const name = String(le.borrowerName ?? '').trim();
      if (!name) continue;
      const key = name.toLowerCase();
      if (!map.has(key)) {
        map.set(key, { name, loanCount: 0 });
      }
    }
    for (const assigned of userForm.allowedBorrowers) {
      const name = assigned.trim();
      if (!name) continue;
      const key = name.toLowerCase();
      if (!map.has(key)) {
        map.set(key, { name, loanCount: 0 });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [loans, loanExpenses, userForm.allowedBorrowers]);

  const filteredBorrowerOptions = useMemo(() => {
    const q = borrowerSearch.trim().toLowerCase();
    if (!q) return borrowerOptions;
    return borrowerOptions.filter((b) => b.name.toLowerCase().includes(q));
  }, [borrowerOptions, borrowerSearch]);

  const toggleAllowedBorrower = (borrowerName: string) => {
    const key = borrowerName.trim().toLowerCase();
    setUserForm((prev) => {
      const exists = prev.allowedBorrowers.some((b) => b.toLowerCase() === key);
      if (exists) {
        return {
          ...prev,
          allowedBorrowers: prev.allowedBorrowers.filter((b) => b.toLowerCase() !== key),
        };
      }
      if (prev.allowedBorrowers.length >= BLUEPRINT_LIMITS.WorkspaceMember.maxAllowedBorrowers) {
        return prev;
      }
      return {
        ...prev,
        allowedBorrowers: [...prev.allowedBorrowers, borrowerName.trim()],
      };
    });
  };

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

  const refreshMembers = useCallback(async () => {
    setMembersLoading(true);
    setMembersError(null);
    try {
      const list = await listWorkspaceMembers(user, workspace?.ownerPhotoDataUrl || '');
      setMembers(list);
    } catch (err) {
      setMembersError(err instanceof Error ? err.message : 'Unable to load workspace users.');
    } finally {
      setMembersLoading(false);
    }
  }, [user, workspace?.ownerPhotoDataUrl]);

  useEffect(() => {
    void refreshMembers();
  }, [refreshMembers]);

  const openAddUserModal = () => {
    setEditingMember(null);
    setUserForm({
      name: '',
      email: '',
      phone: '',
      address: '',
      role: 'Operator',
      allowedClients: [],
      allowedBorrowers: [],
      photoDataUrl: '',
      password: '',
    });
    setClientSearch('');
    setBorrowerSearch('');
    setUserFormError(null);
    setUserModalOpen(true);
  };

  const openEditUserModal = (member: WorkspaceMember) => {
    setEditingMember(member);
    setUserForm({
      name: member.name,
      email: member.email,
      phone: member.phone,
      address: member.address,
      role: member.role,
      allowedClients:
        member.role === 'Operator' ? normalizeAllowedClients(member.allowedClients) : [],
      allowedBorrowers:
        member.role === 'Operator' ? normalizeAllowedBorrowers(member.allowedBorrowers) : [],
      photoDataUrl: member.photoDataUrl || '',
      password: '',
    });
    setClientSearch('');
    setBorrowerSearch('');
    setUserFormError(null);
    setUserModalOpen(true);
  };

  const handlePhotoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUserFormError(null);
    setPhotoProcessing(true);
    try {
      const dataUrl = await processProfilePictureFile(file);
      setUserForm((f) => ({ ...f, photoDataUrl: dataUrl }));
    } catch (err) {
      setUserFormError(err instanceof Error ? err.message : 'Unable to process image.');
    } finally {
      setPhotoProcessing(false);
    }
  };

  const handleSaveMember = async (e: React.FormEvent) => {
    e.preventDefault();
    setUserFormError(null);
    setMembersNotice(null);

    if (editingMember?.isPrimaryOwner && !IS_MARIADB_MODE) {
      setUserSaving(true);
      try {
        await updateWorkspaceOwnerPhoto(uid, Boolean(workspace), userForm.photoDataUrl);
        setMembersNotice('Updated profile picture for Primary Administrator.');
        setUserModalOpen(false);
        await refreshMembers();
      } catch (err) {
        setUserFormError(err instanceof Error ? err.message : 'Unable to save profile picture.');
      } finally {
        setUserSaving(false);
      }
      return;
    }

    if (!userForm.name.trim()) {
      setUserFormError('Name is required.');
      return;
    }
    if (!editingMember && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(userForm.email.trim())) {
      setUserFormError('Please enter a valid Email ID (e.g. operator@shiventerprise.org).');
      return;
    }
    if (!editingMember && userForm.password.length < 8) {
      setUserFormError('Password must be at least 8 characters long.');
      return;
    }
    if (editingMember && IS_MARIADB_MODE && userForm.password && userForm.password.length < 8) {
      setUserFormError('New password must be at least 8 characters long.');
      return;
    }

    const allowedClients =
      userForm.role === 'Operator' ? normalizeAllowedClients(userForm.allowedClients) : [];
    const allowedBorrowers =
      userForm.role === 'Operator' ? normalizeAllowedBorrowers(userForm.allowedBorrowers) : [];

    setUserSaving(true);
    try {
      if (editingMember) {
        await updateWorkspaceMember(user, editingMember.id, {
          name: userForm.name,
          address: userForm.address,
          phone: userForm.phone,
          role: userForm.role,
          allowedClients,
          allowedBorrowers,
          photoDataUrl: userForm.photoDataUrl,
          password: IS_MARIADB_MODE ? userForm.password : undefined,
        });
        setMembersNotice(`Updated user ${userForm.name.trim()} (${userForm.role}).`);
      } else {
        const created = await createWorkspaceMember(user, {
          name: userForm.name,
          address: userForm.address,
          phone: userForm.phone,
          email: userForm.email,
          role: userForm.role,
          allowedClients,
          allowedBorrowers,
          photoDataUrl: userForm.photoDataUrl,
          password: userForm.password,
        });
        setMembersNotice(`Added ${created.name} (${created.email}) as ${created.role}.`);
      }
      setUserModalOpen(false);
      await refreshMembers();
    } catch (err) {
      setUserFormError(err instanceof Error ? err.message : 'Unable to save workspace user.');
    } finally {
      setUserSaving(false);
    }
  };

  const handleConfirmDeleteMember = async () => {
    if (!deleteTarget) return;
    setMembersError(null);
    setMembersNotice(null);
    setDeletingMember(true);
    try {
      await deleteWorkspaceMember(user, deleteTarget.id);
      setMembersNotice(`Removed ${deleteTarget.name || deleteTarget.email} from workspace access.`);
      setDeleteTarget(null);
      await refreshMembers();
    } catch (err) {
      setMembersError(err instanceof Error ? err.message : 'Unable to remove workspace user.');
      setDeleteTarget(null);
    } finally {
      setDeletingMember(false);
    }
  };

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

        {isAdmin ? (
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
                className="px-4 py-2 bg-black hover:bg-red-600 disabled:opacity-60 text-white text-xs font-semibold rounded-md transition-colors cursor-pointer"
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
        ) : (
          <div className="space-y-3 text-xs text-slate-700 bg-slate-50 p-4 rounded-md border border-slate-200">
            <div><span className="font-semibold text-slate-900">Organization Name:</span> {workspace?.companyName || 'Shiv Enterprise ERP'}</div>
            <div><span className="font-semibold text-slate-900">Registered Address:</span> {workspace?.companyAddress || '—'}</div>
            <div><span className="font-semibold text-slate-900">Currency:</span> {workspace?.currencyCode || 'INR'}</div>
            <div className="text-[11px] text-slate-500 pt-1">Workspace profile settings are managed by your administrator.</div>
          </div>
        )}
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

      {isAdmin && (
        <>
      {/* Workspace Users & Role Permissions */}
      <div className="max-w-4xl bg-white border border-slate-200 rounded-lg p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="p-2 rounded-md bg-slate-100 text-slate-700 shrink-0">
              <Users className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Workspace Users &amp; Role Permissions
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                Create team logins using organization emails (e.g.{' '}
                <span className="font-mono text-slate-700">name@shiventerprise.org</span>) and control access privileges.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={openAddUserModal}
            className="inline-flex items-center justify-center gap-2 px-3.5 py-2 bg-black hover:bg-red-600 text-white text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <UserPlus className="w-3.5 h-3.5" />
            <span>Add User</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="p-3.5 rounded-md bg-indigo-50/60 border border-indigo-200/80 space-y-1">
            <div className="text-xs font-semibold text-indigo-950">Administrator — Full Access</div>
            <p className="text-[11px] text-indigo-900/80 leading-relaxed">
              Create, edit, update status, remove or delete records, upload documents, run database backups, and manage users.
            </p>
          </div>
          <div className="p-3.5 rounded-md bg-slate-50 border border-slate-200 space-y-1">
            <div className="text-xs font-semibold text-slate-900">Operator — View &amp; Export Only</div>
            <p className="text-[11px] text-slate-600 leading-relaxed">
              View ledgers, search/filter entries, download firm documents, and export final PDF &amp; Excel reports without editing rights.
            </p>
          </div>
        </div>

        {membersError && (
          <div className="p-3 rounded-md bg-red-50 border border-red-200 text-xs text-red-700">
            {membersError}
          </div>
        )}
        {membersNotice && (
          <div className="p-3 rounded-md bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center gap-2">
            <Check className="w-4 h-4 shrink-0" />
            <span>{membersNotice}</span>
          </div>
        )}

        <div className="border border-slate-200 rounded-md overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <th className="py-2.5 px-3.5">Name &amp; Email ID</th>
                  <th className="py-2.5 px-3.5 whitespace-nowrap">Phone No</th>
                  <th className="py-2.5 px-3.5">Address</th>
                  <th className="py-2.5 px-3.5">Role</th>
                  <th className="py-2.5 px-3.5">Client &amp; Borrower Access</th>
                  <th className="py-2.5 px-3.5 text-right whitespace-nowrap">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {membersLoading ? (
                  <tr>
                    <td colSpan={6} className="py-6 px-4 text-center text-slate-500">
                      Loading workspace users...
                    </td>
                  </tr>
                ) : members.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-6 px-4 text-center text-slate-500">
                      No additional workspace users configured yet.
                    </td>
                  </tr>
                ) : (
                  members.map((member) => {
                    const isSelf = member.id === user.uid;
                    const canEdit = true;
                    const canDelete = !member.isPrimaryOwner && !isSelf;
                    const assignedClients =
                      member.role === 'Operator'
                        ? normalizeAllowedClients(member.allowedClients)
                        : [];
                    const assignedBorrowers =
                      member.role === 'Operator'
                        ? normalizeAllowedBorrowers(member.allowedBorrowers)
                        : [];
                    const displayLabel =
                      member.name || (member.isPrimaryOwner ? 'Primary Administrator' : member.email);

                    return (
                      <tr key={member.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-3.5">
                          <div className="flex items-center gap-2.5 min-w-0">
                            {member.photoDataUrl ? (
                              <img
                                src={member.photoDataUrl}
                                alt={`${displayLabel} avatar`}
                                className="w-8 h-8 rounded-full object-cover border border-slate-200 shrink-0 bg-slate-100"
                              />
                            ) : (
                              <div className="w-8 h-8 rounded-full bg-slate-900 text-white text-[11px] font-bold flex items-center justify-center shrink-0">
                                {getUserInitials(member.name, member.email)}
                              </div>
                            )}
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-semibold text-slate-900">
                                  {displayLabel}
                                </span>
                                {member.isPrimaryOwner && (
                                  <span className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                                    Primary Owner
                                  </span>
                                )}
                                {isSelf && (
                                  <span className="rounded border border-blue-200 bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold text-blue-700">
                                    You
                                  </span>
                                )}
                              </div>
                              <div className="font-mono text-[11px] text-slate-500 mt-0.5 truncate">
                                {member.email}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-3.5 font-mono text-slate-700 whitespace-nowrap">
                          {member.phone || '—'}
                        </td>
                        <td className="py-3 px-3.5 text-slate-600 max-w-[200px] truncate" title={member.address || ''}>
                          {member.address || '—'}
                        </td>
                        <td className="py-3 px-3.5 whitespace-nowrap">
                          <span
                            className={`inline-block rounded border px-2 py-0.5 text-[11px] font-semibold ${
                              member.role === 'Administrator'
                                ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                                : 'bg-slate-100 text-slate-700 border-slate-200'
                            }`}
                          >
                            {member.role}
                          </span>
                        </td>
                        <td className="py-3 px-3.5 max-w-[240px]">
                          {member.role === 'Administrator' ||
                          (assignedClients.length === 0 && assignedBorrowers.length === 0) ? (
                            <span className="text-[11px] text-slate-500">All Clients &amp; Borrowers</span>
                          ) : (
                            <div className="space-y-1 text-[11px] leading-snug">
                              <div
                                className={
                                  assignedClients.length > 0
                                    ? 'font-medium text-blue-800'
                                    : 'text-slate-500'
                                }
                                title={
                                  assignedClients.length > 0
                                    ? `Clients: ${assignedClients.join(', ')}`
                                    : 'All clients'
                                }
                              >
                                <span className="text-slate-500 font-normal">Clients: </span>
                                {assignedClients.length === 0
                                  ? 'All'
                                  : assignedClients.length <= 2
                                    ? assignedClients.join(', ')
                                    : `${assignedClients.slice(0, 2).join(', ')} +${assignedClients.length - 2} more`}
                              </div>
                              <div
                                className={
                                  assignedBorrowers.length > 0
                                    ? 'font-medium text-emerald-800'
                                    : 'text-slate-500'
                                }
                                title={
                                  assignedBorrowers.length > 0
                                    ? `Borrowers: ${assignedBorrowers.join(', ')}`
                                    : assignedClients.length > 0
                                      ? 'Client-linked borrowers only'
                                      : 'All borrowers'
                                }
                              >
                                <span className="text-slate-500 font-normal">Borrowers: </span>
                                {assignedBorrowers.length === 0
                                  ? assignedClients.length > 0
                                    ? 'Client-linked'
                                    : 'All'
                                  : assignedBorrowers.length <= 2
                                    ? assignedBorrowers.join(', ')
                                    : `${assignedBorrowers.slice(0, 2).join(', ')} +${assignedBorrowers.length - 2} more`}
                              </div>
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-3.5 text-right whitespace-nowrap">
                          {canEdit || canDelete ? (
                            <div className="inline-flex items-center gap-1">
                              {canEdit && (
                                <button
                                  type="button"
                                  onClick={() => openEditUserModal(member)}
                                  className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded cursor-pointer"
                                  title="Edit user details and role"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {canDelete && (
                                <button
                                  type="button"
                                  onClick={() => setDeleteTarget(member)}
                                  className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded cursor-pointer"
                                  title="Remove user access"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          ) : (
                            <span className="text-[11px] text-slate-400">Owner</span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Add / Edit Workspace User Modal */}
      <Modal
        open={userModalOpen}
        onClose={() => !userSaving && setUserModalOpen(false)}
        title={editingMember ? 'Edit Workspace User' : 'Add Workspace User'}
        subtitle="Configure user profile, @shiventerprise.org email ID, and access role."
      >
        <form onSubmit={handleSaveMember} className="space-y-4">
          {userFormError && (
            <div className="p-3 rounded-md bg-red-50 border border-red-200 text-xs text-red-700 leading-relaxed">
              {userFormError}
            </div>
          )}

          {/* Profile Picture Uploader */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-4 p-3.5 rounded-md border border-slate-200 bg-slate-50/70">
            <div className="relative shrink-0">
              {userForm.photoDataUrl ? (
                <img
                  src={userForm.photoDataUrl}
                  alt="User profile preview"
                  className="w-16 h-16 rounded-full object-cover border border-slate-300 bg-white"
                />
              ) : (
                <div className="w-16 h-16 rounded-full bg-slate-900 text-white text-base font-bold flex items-center justify-center border border-slate-300">
                  {getUserInitials(userForm.name, userForm.email)}
                </div>
              )}
            </div>
            <div className="flex-1 min-w-0 space-y-1.5">
              <div className="text-xs font-semibold text-slate-800">Profile Picture</div>
              <p className="text-[11px] text-slate-500">
                Upload a photo (JPG, PNG, or WebP). Automatically cropped and resized to fit cleanly in the sidebar.
              </p>
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <input
                  ref={photoInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={handlePhotoSelect}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={photoProcessing || userSaving}
                  onClick={() => photoInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-white hover:bg-slate-100 border border-slate-300 rounded-md cursor-pointer disabled:opacity-50"
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span>
                    {photoProcessing
                      ? 'Processing...'
                      : userForm.photoDataUrl
                        ? 'Change Photo'
                        : 'Upload Photo'}
                  </span>
                </button>
                {userForm.photoDataUrl && (
                  <button
                    type="button"
                    disabled={photoProcessing || userSaving}
                    onClick={() => setUserForm((f) => ({ ...f, photoDataUrl: '' }))}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 border border-red-200 rounded-md cursor-pointer disabled:opacity-50"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>Remove</span>
                  </button>
                )}
              </div>
            </div>
          </div>

          {editingMember?.isPrimaryOwner && !IS_MARIADB_MODE && (
            <div className="p-3 rounded-md bg-amber-50 border border-amber-200 text-xs text-amber-900">
              Your Primary Owner email, name, and role are managed by your owner authentication account. Use the photo uploader above to update your sidebar profile picture.
            </div>
          )}

          {!(editingMember?.isPrimaryOwner && !IS_MARIADB_MODE) && (
            <>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="member-name"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                Full Name *
              </label>
              <input
                id="member-name"
                type="text"
                required
                maxLength={BLUEPRINT_LIMITS.WorkspaceMember.name.maxLength}
                placeholder="e.g. Rahul Sharma"
                value={userForm.name}
                onChange={(e) => setUserForm((f) => ({ ...f, name: e.target.value }))}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>

            <div>
              <label
                htmlFor="member-email"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                Email ID (Username) *
              </label>
              <input
                id="member-email"
                type="email"
                required
                disabled={Boolean(editingMember)}
                maxLength={BLUEPRINT_LIMITS.WorkspaceMember.email.maxLength}
                placeholder="operator@shiventerprise.org"
                value={userForm.email}
                onChange={(e) => setUserForm((f) => ({ ...f, email: e.target.value }))}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md disabled:bg-slate-100 disabled:text-slate-500"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="member-phone"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                Phone No
              </label>
              <input
                id="member-phone"
                type="tel"
                maxLength={BLUEPRINT_LIMITS.WorkspaceMember.phone.maxLength}
                placeholder="e.g. 9864602637"
                value={userForm.phone}
                onChange={(e) => setUserForm((f) => ({ ...f, phone: e.target.value }))}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>

            <div>
              <label
                htmlFor="member-role"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                Role &amp; Privileges *
              </label>
              <select
                id="member-role"
                value={userForm.role}
                disabled={Boolean(
                  editingMember && (editingMember.isPrimaryOwner || editingMember.id === user.uid),
                )}
                onChange={(e) => {
                  const nextRole = e.target.value as UserRole;
                  setUserForm((f) => ({
                    ...f,
                    role: nextRole,
                    allowedClients: nextRole === 'Administrator' ? [] : f.allowedClients,
                    allowedBorrowers: nextRole === 'Administrator' ? [] : f.allowedBorrowers,
                  }));
                }}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white disabled:bg-slate-100 disabled:text-slate-500"
              >
                <option value="Operator">Operator (View Data &amp; Export Reports Only)</option>
                <option value="Administrator">Administrator (Full Access: Edit / Delete)</option>
              </select>
            </div>
          </div>

          <div>
            <label
              htmlFor="member-address"
              className="block text-xs font-medium text-slate-700 mb-1"
            >
              Address
            </label>
            <input
              id="member-address"
              type="text"
              maxLength={BLUEPRINT_LIMITS.WorkspaceMember.address.maxLength}
              placeholder="e.g. Barthakur Mill Road, Ulubari, Guwahati - 781007"
              value={userForm.address}
              onChange={(e) => setUserForm((f) => ({ ...f, address: e.target.value }))}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>

          {userForm.role === 'Operator' ? (
            <div className="space-y-2 rounded-md border border-slate-200 bg-slate-50/80 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-800">
                    Client Name Access (Multi-Select)
                  </label>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Select one or more clients to restrict this Operator to only those projects and all associated data. Leave empty for all clients.
                  </p>
                </div>
                {clientOptions.length > 0 && (
                  <div className="flex items-center gap-2 text-[11px] shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        setUserForm((f) => ({
                          ...f,
                          allowedClients: clientOptions
                            .slice(0, BLUEPRINT_LIMITS.WorkspaceMember.maxAllowedClients)
                            .map((c) => c.name),
                        }))
                      }
                      className="font-medium text-blue-700 hover:underline cursor-pointer"
                    >
                      Select All
                    </button>
                    <span className="text-slate-300">|</span>
                    <button
                      type="button"
                      onClick={() => setUserForm((f) => ({ ...f, allowedClients: [] }))}
                      className="font-medium text-slate-600 hover:underline cursor-pointer"
                    >
                      Clear
                    </button>
                  </div>
                )}
              </div>

              {clientOptions.length > 5 && (
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={clientSearch}
                    onChange={(e) => setClientSearch(e.target.value)}
                    placeholder="Filter client names..."
                    className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                  />
                </div>
              )}

              {clientOptions.length === 0 ? (
                <div className="text-xs text-slate-500 py-2">
                  No clients found yet. Create a Work Order first to assign specific clients to an Operator.
                </div>
              ) : filteredClientOptions.length === 0 ? (
                <div className="text-xs text-slate-500 py-2">
                  No client names match &ldquo;{clientSearch}&rdquo;.
                </div>
              ) : (
                <div className="max-h-40 overflow-y-auto bg-white border border-slate-200 rounded-md divide-y divide-slate-100">
                  {filteredClientOptions.map((opt) => {
                    const checked = userForm.allowedClients.some(
                      (c) => c.toLowerCase() === opt.name.toLowerCase(),
                    );
                    return (
                      <label
                        key={opt.name.toLowerCase()}
                        className={`flex items-center justify-between gap-3 px-3 py-2 text-xs cursor-pointer hover:bg-slate-50 ${
                          checked ? 'bg-blue-50/70' : ''
                        }`}
                      >
                        <span className="flex items-center gap-2.5 min-w-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleAllowedClient(opt.name)}
                            className="h-3.5 w-3.5 rounded border-slate-300 text-blue-700 focus:ring-blue-600"
                          />
                          <span className="font-medium text-slate-800 truncate">{opt.name}</span>
                        </span>
                        <span className="text-[11px] text-slate-400 whitespace-nowrap shrink-0">
                          {opt.projectCount === 0
                            ? 'Unlinked'
                            : `${opt.projectCount} ${opt.projectCount === 1 ? 'project' : 'projects'}`}
                        </span>
                      </label>
                    );
                  })}
                </div>
              )}

              <div className="text-[11px] font-medium text-slate-600">
                {userForm.allowedClients.length === 0
                  ? 'Access scope: All clients and projects'
                  : `Selected (${userForm.allowedClients.length}/${BLUEPRINT_LIMITS.WorkspaceMember.maxAllowedClients}): ${userForm.allowedClients.join(', ')}`}
              </div>

              <div className="pt-3 mt-3 border-t border-slate-200 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <label className="block text-xs font-semibold text-slate-800">
                      Name of Borrower Access (Multi-Select)
                    </label>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Select one or more borrowers whose loans and loan expenses this Operator can view. Leave empty to follow the client scope above (or all borrowers if no clients are selected).
                    </p>
                  </div>
                  {borrowerOptions.length > 0 && (
                    <div className="flex items-center gap-2 text-[11px] shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          setUserForm((f) => ({
                            ...f,
                            allowedBorrowers: borrowerOptions
                              .slice(0, BLUEPRINT_LIMITS.WorkspaceMember.maxAllowedBorrowers)
                              .map((b) => b.name),
                          }))
                        }
                        className="font-medium text-blue-700 hover:underline cursor-pointer"
                      >
                        Select All
                      </button>
                      <span className="text-slate-300">|</span>
                      <button
                        type="button"
                        onClick={() => setUserForm((f) => ({ ...f, allowedBorrowers: [] }))}
                        className="font-medium text-slate-600 hover:underline cursor-pointer"
                      >
                        Clear
                      </button>
                    </div>
                  )}
                </div>

                {borrowerOptions.length > 5 && (
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={borrowerSearch}
                      onChange={(e) => setBorrowerSearch(e.target.value)}
                      placeholder="Filter borrower names..."
                      className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                    />
                  </div>
                )}

                {borrowerOptions.length === 0 ? (
                  <div className="text-xs text-slate-500 py-2">
                    No borrowers found yet. Add a loan entry first to assign specific borrowers to an Operator.
                  </div>
                ) : filteredBorrowerOptions.length === 0 ? (
                  <div className="text-xs text-slate-500 py-2">
                    No borrower names match &ldquo;{borrowerSearch}&rdquo;.
                  </div>
                ) : (
                  <div className="max-h-40 overflow-y-auto bg-white border border-slate-200 rounded-md divide-y divide-slate-100">
                    {filteredBorrowerOptions.map((opt) => {
                      const checked = userForm.allowedBorrowers.some(
                        (b) => b.toLowerCase() === opt.name.toLowerCase(),
                      );
                      return (
                        <label
                          key={opt.name.toLowerCase()}
                          className={`flex items-center justify-between gap-3 px-3 py-2 text-xs cursor-pointer hover:bg-slate-50 ${
                            checked ? 'bg-emerald-50/70' : ''
                          }`}
                        >
                          <span className="flex items-center gap-2.5 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleAllowedBorrower(opt.name)}
                              className="h-3.5 w-3.5 rounded border-slate-300 text-emerald-700 focus:ring-emerald-600"
                            />
                            <span className="font-medium text-slate-800 truncate">{opt.name}</span>
                          </span>
                          <span className="text-[11px] text-slate-400 whitespace-nowrap shrink-0">
                            {opt.loanCount === 0
                              ? 'Expenses only'
                              : `${opt.loanCount} ${opt.loanCount === 1 ? 'loan' : 'loans'}`}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                )}

                <div className="text-[11px] font-medium text-slate-600">
                  {userForm.allowedBorrowers.length === 0
                    ? userForm.allowedClients.length > 0
                      ? 'Borrower scope: Linked to selected clients only'
                      : 'Borrower scope: All borrowers'
                    : `Selected (${userForm.allowedBorrowers.length}/${BLUEPRINT_LIMITS.WorkspaceMember.maxAllowedBorrowers}): ${userForm.allowedBorrowers.join(', ')}`}
                </div>
              </div>
            </div>
          ) : (
            <div className="rounded-md border border-indigo-100 bg-indigo-50/50 px-3 py-2 text-[11px] text-indigo-900">
              Administrators automatically have full access to all clients, projects, borrowers, and workspace settings.
            </div>
          )}

          {!editingMember ? (
            <div>
              <label
                htmlFor="member-password"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                Initial Password * (min 8 chars)
              </label>
              <input
                id="member-password"
                type="password"
                required
                minLength={8}
                autoComplete="new-password"
                placeholder="Minimum 8 characters"
                value={userForm.password}
                onChange={(e) => setUserForm((f) => ({ ...f, password: e.target.value }))}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
          ) : IS_MARIADB_MODE ? (
            <div>
              <label
                htmlFor="member-reset-password"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                Reset Password (optional, min 8 chars)
              </label>
              <input
                id="member-reset-password"
                type="password"
                minLength={8}
                autoComplete="new-password"
                placeholder="Leave blank to keep existing password"
                value={userForm.password}
                onChange={(e) => setUserForm((f) => ({ ...f, password: e.target.value }))}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
          ) : (
            <div className="p-2.5 rounded-md bg-slate-50 border border-slate-200 text-[11px] text-slate-600">
              In Firebase mode, users can update or reset their own password via Forgot Password on the sign-in page.
            </div>
          )}
            </>
          )}

          <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-200">
            <button
              type="button"
              disabled={userSaving}
              onClick={() => setUserModalOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={userSaving}
              className="px-4 py-2 bg-black hover:bg-red-600 disabled:opacity-60 text-white text-xs font-semibold rounded-md transition-colors cursor-pointer"
            >
              {userSaving ? 'Saving...' : editingMember ? 'Save Changes' : 'Add User'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Remove Workspace User Confirmation Modal */}
      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => !deletingMember && setDeleteTarget(null)}
        title="Remove Workspace User"
        maxWidth="max-w-md"
      >
        <div className="space-y-4">
          <p className="text-xs text-slate-600 leading-relaxed">
            Are you sure you want to remove{' '}
            <span className="font-semibold text-slate-900">
              {deleteTarget?.name || deleteTarget?.email}
            </span>{' '}
            (<span className="font-mono text-slate-700">{deleteTarget?.email}</span>) from this
            workspace? They will no longer be able to access or export ERP records.
          </p>
          <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-200">
            <button
              type="button"
              disabled={deletingMember}
              onClick={() => setDeleteTarget(null)}
              className="px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={deletingMember}
              onClick={() => void handleConfirmDeleteMember()}
              className="px-4 py-2 bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white text-xs font-semibold rounded-md cursor-pointer"
            >
              {deletingMember ? 'Removing...' : 'Remove User'}
            </button>
          </div>
        </div>
      </Modal>
        </>
      )}
    </div>
  );
}
