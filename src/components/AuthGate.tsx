import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Lock,
  Mail,
  ShieldCheck,
} from 'lucide-react';
import {
  bootstrapMariaAccount,
  completeMariaPasswordReset,
  getMariaAuthStatus,
  requestPasswordReset,
  signInAccount,
} from '../lib/authSession';
import { IS_MARIADB_MODE } from '../lib/backendConfig';
import { consumeAutoLogoutNotice, recordSessionActivity } from '../lib/sessionTimeout';

function formatAuthError(err: unknown): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code ?? '')
      : '';
  switch (code) {
    case 'auth/operation-not-allowed':
      return 'Email/Password sign-in is not enabled in Firebase Authentication yet. Enable the Email/Password provider in Firebase Console and add the user account there.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Invalid username or password. Verify your credentials or confirm the account is created in Firebase Authentication.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address as the username.';
    case 'auth/user-disabled':
      return 'This account has been disabled in Firebase Authentication.';
    case 'auth/too-many-requests':
      return 'Too many failed sign-in attempts. Please wait a moment before trying again.';
    default:
      return err instanceof Error ? err.message : 'Unable to sign in. Please try again.';
  }
}

export function AuthGate() {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [needsBootstrap, setNeedsBootstrap] = useState(false);
  const [resetToken, setResetToken] = useState<string | null>(() => {
    if (!IS_MARIADB_MODE || typeof window === 'undefined') return null;
    const token = new URLSearchParams(window.location.search).get('resetToken');
    return token && token.trim() ? token.trim() : null;
  });
  const [resetPasswordVal, setResetPasswordVal] = useState('');
  const [resetConfirmVal, setResetConfirmVal] = useState('');
  const [completingReset, setCompletingReset] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const autoLogoutMsg = consumeAutoLogoutNotice();
    if (autoLogoutMsg) {
      setNotice(autoLogoutMsg);
    }
    if (IS_MARIADB_MODE) {
      getMariaAuthStatus()
        .then((res) => setNeedsBootstrap(!res.hasUsers))
        .catch(() => {
          // Ignore status probe failure; user will see clear API error on submit if DB is down
        });
    }
  }, []);

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    const trimmedEmail = username.trim();
    if (!trimmedEmail || !password) {
      setError('Please enter both your username and password.');
      return;
    }

    if (IS_MARIADB_MODE && needsBootstrap) {
      if (password.length < 8) {
        setError('Admin password must be at least 8 characters long.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }
    }

    setSigningIn(true);
    try {
      recordSessionActivity();
      if (IS_MARIADB_MODE && needsBootstrap) {
        await bootstrapMariaAccount(trimmedEmail, password);
      } else {
        await signInAccount(trimmedEmail, password);
      }
    } catch (err) {
      setError(formatAuthError(err));
    } finally {
      setSigningIn(false);
    }
  };

  const handlePasswordReset = async () => {
    setError(null);
    setNotice(null);
    const trimmedEmail = username.trim();
    if (!trimmedEmail) {
      setError('Enter your username email above first to receive a password reset link.');
      return;
    }
    setResetting(true);
    try {
      const msg = await requestPasswordReset(trimmedEmail);
      setNotice(msg);
    } catch (err) {
      setError(formatAuthError(err));
    } finally {
      setResetting(false);
    }
  };

  const clearResetTokenParam = () => {
    setResetToken(null);
    setResetPasswordVal('');
    setResetConfirmVal('');
    if (typeof window !== 'undefined') {
      window.history.replaceState({}, '', window.location.pathname);
    }
  };

  const handleCompleteReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetToken) return;
    setError(null);
    setNotice(null);

    if (resetPasswordVal.length < 8) {
      setError('New password must be at least 8 characters long.');
      return;
    }
    if (resetPasswordVal !== resetConfirmVal) {
      setError('Passwords do not match.');
      return;
    }

    setCompletingReset(true);
    try {
      const msg = await completeMariaPasswordReset(resetToken, resetPasswordVal);
      clearResetTokenParam();
      setPassword('');
      setNotice(msg);
    } catch (err) {
      setError(formatAuthError(err));
    } finally {
      setCompletingReset(false);
    }
  };

  return (
    <div className="relative min-h-screen bg-slate-950 flex flex-col justify-between overflow-hidden">
      <div className="fixed inset-0 z-0 pointer-events-none overflow-hidden" aria-hidden="true">
        <img
          src="/src/assets/images/high_voltage_bg_1797580968896.jpg"
          alt=""
          referrerPolicy="no-referrer"
          className="w-full h-full object-cover opacity-[0.45] brightness-75 contrast-110 saturate-75"
        />
        <div className="absolute inset-0 bg-gradient-to-b from-slate-950/70 via-slate-900/55 to-slate-950/85" />
      </div>

      <header className="relative z-10 border-b border-slate-200 bg-white/95 backdrop-blur-[2px] px-6 py-3.5 flex items-center justify-between gap-8">
        <div className="flex items-center gap-3 shrink-0">
          <img
            src="/assets/aistudio/logo_png_976eda32.png"
            alt="Shiv Enterprise ERP logo"
            className="w-9 h-9 object-contain rounded-full"
          />
          <span className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap">
            Shiv Enterprise ERP
          </span>
        </div>
        <span className="text-xs text-slate-500 whitespace-nowrap shrink-0">
          Operations & Financial Control Suite
        </span>
      </header>

      <main className="relative z-10 flex-1 flex items-center justify-center p-6 md:p-12">
        <div className="max-w-5xl w-full grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
          <section className="lg:col-span-7 bg-white/95 backdrop-blur-sm border border-slate-200/80 shadow-xl rounded-lg p-8 flex flex-col justify-between space-y-8">
            <div className="space-y-4">
              <p className="text-xs font-medium text-blue-700 tracking-wide">
                Contract, Vendor & Site Ledger
              </p>
              <h1 className="text-3xl font-bold text-slate-900 tracking-tight text-balance">
                Unified financial tracking for work orders, labour, inventory, and vendor balances.
              </h1>
              <p className="text-sm text-slate-600 leading-relaxed max-w-xl">
                Record work orders with purchase order dates, track earnest money and security
                money deposits, monitor site stock thresholds, disburse labour wages, manage firm
                documents, and generate audit-ready PDF & Excel statements.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-4 border-t border-slate-100">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <CheckCircle2 className="w-4 h-4 text-blue-700 shrink-0" />
                  <span>Work Orders, POs & Deposits</span>
                </div>
                <p className="text-xs text-slate-500">
                  Track contract values, dated PO entries, EMD, and SD Money.
                </p>
              </div>
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <CheckCircle2 className="w-4 h-4 text-blue-700 shrink-0" />
                  <span>Vendor & Labour Ledgers</span>
                </div>
                <p className="text-xs text-slate-500">
                  Compute live remaining vendor balances and multi-installment wage registers.
                </p>
              </div>
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <FileSpreadsheet className="w-4 h-4 text-blue-700 shrink-0" />
                  <span>Expenses, Loans & Stock</span>
                </div>
                <p className="text-xs text-slate-500">
                  Track project expenses, loan repayments, and inventory stock levels.
                </p>
              </div>
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <ShieldCheck className="w-4 h-4 text-blue-700 shrink-0" />
                  <span>Documents & Audit Exports</span>
                </div>
                <p className="text-xs text-slate-500">
                  Manage statutory firm certificates and download PDF/Excel statements.
                </p>
              </div>
            </div>
          </section>

          <section className="lg:col-span-5 bg-slate-900/95 backdrop-blur-sm border border-slate-700/80 shadow-2xl text-white rounded-lg p-8 flex flex-col justify-between space-y-6">
            <div className="space-y-2">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-white p-0.5 shrink-0 flex items-center justify-center">
                  <img
                    src="/assets/aistudio/logo_png_976eda32.png"
                    alt="Shiv Enterprise ERP logo"
                    className="w-full h-full object-contain rounded-full"
                  />
                </div>
                <div>
                  <h2 className="text-xl font-semibold tracking-tight text-white">
                    {IS_MARIADB_MODE && resetToken
                      ? 'Set New Password'
                      : IS_MARIADB_MODE && needsBootstrap
                        ? 'First-Run Admin Setup'
                        : 'Dashboard Login'}
                  </h2>
                  <p className="text-xs text-slate-400">
                    {IS_MARIADB_MODE ? 'MariaDB VPS Workspace' : 'Shiv Enterprise ERP Workspace'}
                  </p>
                </div>
              </div>
              <p className="text-sm text-slate-300 leading-relaxed pt-1">
                {IS_MARIADB_MODE && resetToken
                  ? 'Enter a new password (at least 8 characters) to restore access to your workspace.'
                  : IS_MARIADB_MODE && needsBootstrap
                    ? 'No users exist in MariaDB yet. Create your first admin login below, or run the migration script on your VPS to import your Firebase account and data.'
                    : 'Sign in with your authorized workspace username and password to access your financial records.'}
              </p>
            </div>

            {IS_MARIADB_MODE && resetToken ? (
              <form onSubmit={handleCompleteReset} className="space-y-4">
                {error && (
                  <div className="p-3 rounded-md bg-red-950/70 border border-red-800 text-xs text-red-200 leading-relaxed">
                    {error}
                  </div>
                )}
                {notice && (
                  <div className="p-3 rounded-md bg-emerald-950/70 border border-emerald-800 text-xs text-emerald-200 leading-relaxed">
                    {notice}
                  </div>
                )}

                <div>
                  <label
                    htmlFor="reset-new-password"
                    className="block text-xs font-medium text-slate-300 mb-1.5"
                  >
                    New Password
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      id="reset-new-password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={8}
                      autoComplete="new-password"
                      value={resetPasswordVal}
                      onChange={(e) => setResetPasswordVal(e.target.value)}
                      placeholder="Enter new password (min 8 chars)"
                      className="w-full pl-9 pr-10 py-2.5 text-sm bg-slate-800 border border-slate-700 rounded-md text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-200 cursor-pointer"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="reset-confirm-password"
                    className="block text-xs font-medium text-slate-300 mb-1.5"
                  >
                    Confirm New Password
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      id="reset-confirm-password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={8}
                      autoComplete="new-password"
                      value={resetConfirmVal}
                      onChange={(e) => setResetConfirmVal(e.target.value)}
                      placeholder="Re-enter new password"
                      className="w-full pl-9 pr-3 py-2.5 text-sm bg-slate-800 border border-slate-700 rounded-md text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={completingReset}
                  className="w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-blue-700 hover:bg-blue-600 disabled:opacity-60 text-white text-sm font-semibold rounded-md transition-colors cursor-pointer"
                >
                  <span>{completingReset ? 'Updating password...' : 'Reset Password'}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    clearResetTokenParam();
                  }}
                  className="w-full text-center text-xs text-slate-400 hover:text-slate-200 cursor-pointer pt-1"
                >
                  Back to Sign In
                </button>
              </form>
            ) : (
              <form onSubmit={handleSignIn} className="space-y-4">
                {error && (
                  <div className="p-3 rounded-md bg-red-950/70 border border-red-800 text-xs text-red-200 leading-relaxed">
                    {error}
                  </div>
                )}
                {notice && (
                  <div className="p-3 rounded-md bg-emerald-950/70 border border-emerald-800 text-xs text-emerald-200 leading-relaxed">
                    {notice}
                  </div>
                )}

                <div>
                  <label
                    htmlFor="login-username"
                    className="block text-xs font-medium text-slate-300 mb-1.5"
                  >
                    Username
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      id="login-username"
                      type="email"
                      required
                      autoComplete="username"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="Enter your email address"
                      className="w-full pl-9 pr-3 py-2.5 text-sm bg-slate-800 border border-slate-700 rounded-md text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent"
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label
                      htmlFor="login-password"
                      className="block text-xs font-medium text-slate-300"
                    >
                      Password
                    </label>
                    {!(IS_MARIADB_MODE && needsBootstrap) && (
                      <button
                        type="button"
                        onClick={handlePasswordReset}
                        disabled={resetting || signingIn}
                        className="text-xs text-blue-400 hover:text-blue-300 cursor-pointer disabled:opacity-50"
                      >
                        {resetting ? 'Sending...' : 'Forgot password?'}
                      </button>
                    )}
                  </div>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      id="login-password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      autoComplete={needsBootstrap ? 'new-password' : 'current-password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter your password"
                      className="w-full pl-9 pr-10 py-2.5 text-sm bg-slate-800 border border-slate-700 rounded-md text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-200 cursor-pointer"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {IS_MARIADB_MODE && needsBootstrap && (
                  <div>
                    <label
                      htmlFor="login-confirm-password"
                      className="block text-xs font-medium text-slate-300 mb-1.5"
                    >
                      Confirm Password
                    </label>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        id="login-confirm-password"
                        type={showPassword ? 'text' : 'password'}
                        required
                        autoComplete="new-password"
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder="Re-enter password (min 8 chars)"
                        className="w-full pl-9 pr-3 py-2.5 text-sm bg-slate-800 border border-slate-700 rounded-md text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent"
                      />
                    </div>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={signingIn}
                  className="w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-blue-700 hover:bg-blue-600 disabled:opacity-60 text-white text-sm font-semibold rounded-md transition-colors cursor-pointer"
                >
                  <span>
                    {signingIn
                      ? IS_MARIADB_MODE && needsBootstrap
                        ? 'Creating admin...'
                        : 'Signing in...'
                      : IS_MARIADB_MODE && needsBootstrap
                        ? 'Create Admin & Sign In'
                        : 'Sign In'}
                  </span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </form>
            )}

            <p className="text-xs text-slate-400 text-center">
              {IS_MARIADB_MODE
                ? 'Authenticated against your local MariaDB database on this VPS.'
                : 'Authorized account authentication required for cloud ledger sync.'}
            </p>
          </section>
        </div>
      </main>

      <footer className="relative z-10 px-6 py-4 border-t border-slate-200 bg-white/95 backdrop-blur-[2px] text-xs text-slate-500 flex items-center justify-between">
        <span>Shiv Enterprise ERP — Financial & Operations Suite</span>
        <span>{IS_MARIADB_MODE ? 'MariaDB VPS Sync' : 'Cloud Sync Enabled'}</span>
      </footer>
    </div>
  );
}
