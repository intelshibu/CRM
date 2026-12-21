import React, { useEffect, useState } from 'react';
import { ArrowRight, Eye, EyeOff, Lock, Mail, ShieldCheck } from 'lucide-react';
import highVoltageBg from '../assets/images/high_voltage_bg_1797580968896.jpg';
import {
  bootstrapMariaAccount,
  cancelPending2fa,
  completeMariaPasswordReset,
  getMariaAuthStatus,
  requestPasswordReset,
  signInAccount,
  subscribePending2fa,
  verifySignIn2fa,
  type Pending2faChallenge,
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

const FOOTER_MODULES = [
  {
    title: 'Work Orders',
    subtitle: 'Contract values, timelines & billing',
  },
  {
    title: 'P.O & Deposit',
    subtitle: 'Purchase orders, EMD & SD tracking',
  },
  {
    title: 'Vendor & Labour Ledgers',
    subtitle: 'Live balances & wage registers',
  },
  {
    title: 'Expenses, Loans & Stock',
    subtitle: 'Site costs, loan tracker & inventory',
  },
  {
    title: 'Documents & Audit Export',
    subtitle: 'Firm certificates, PDF & Excel reports',
  },
] as const;

export function AuthGate() {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [needsBootstrap, setNeedsBootstrap] = useState(false);
  const [pending2fa, setPending2fa] = useState<Pending2faChallenge | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [verifying2fa, setVerifying2fa] = useState(false);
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
    const unsubPending = subscribePending2fa((state) => {
      setPending2fa(state);
      if (state) {
        setTotpCode('');
      }
    });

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

    return unsubPending;
  }, []);

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    const trimmedEmail = username.trim();
    if (!trimmedEmail || !password) {
      setError('Please enter both your email address and password.');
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
        const res = await signInAccount(trimmedEmail, password);
        if (res.requires2fa) {
          setPassword('');
        }
      }
    } catch (err) {
      setError(formatAuthError(err));
    } finally {
      setSigningIn(false);
    }
  };

  const handleVerify2fa = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    const cleaned = totpCode.replace(/\D+/g, '').slice(0, 6);
    if (cleaned.length !== 6) {
      setError('Please enter the 6-digit code from Google Authenticator.');
      return;
    }

    setVerifying2fa(true);
    try {
      recordSessionActivity();
      await verifySignIn2fa(cleaned);
    } catch (err) {
      setError(formatAuthError(err));
    } finally {
      setVerifying2fa(false);
    }
  };

  const handleCancel2fa = async () => {
    setError(null);
    setNotice(null);
    setTotpCode('');
    setPassword('');
    await cancelPending2fa();
  };

  const handlePasswordReset = async () => {
    setError(null);
    setNotice(null);
    const trimmedEmail = username.trim();
    if (!trimmedEmail) {
      setError('Enter your email address above first to receive a password reset link.');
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

  const isResetMode = IS_MARIADB_MODE && Boolean(resetToken);
  const is2faStep = !isResetMode && Boolean(pending2fa);
  const isBootstrapMode = !isResetMode && !is2faStep && IS_MARIADB_MODE && needsBootstrap;

  return (
    <div className="min-h-screen grid grid-cols-1 lg:grid-cols-2 bg-slate-50">
      {/* Left Brand & Operations Overview Panel */}
      <aside className="relative bg-[#0f172a] text-white flex flex-col justify-between p-8 sm:p-10 lg:p-12 overflow-hidden">
        <div className="absolute inset-0 z-0 pointer-events-none" aria-hidden="true">
          <img
            src={highVoltageBg}
            alt=""
            className="w-full h-full object-cover opacity-25 contrast-110 saturate-75"
          />
          <div className="absolute inset-0 bg-gradient-to-br from-[#0e1525]/92 via-[#111a2e]/88 to-[#0b1120]/96" />
        </div>

        {/* Top Brand Lockup */}
        <div className="relative z-10 flex items-center gap-3.5">
          <div className="w-10 h-10 rounded-lg bg-white p-1 shrink-0 flex items-center justify-center shadow-sm">
            <img
              src="/assets/aistudio/logo_png_976eda32.png"
              alt="Shiv Enterprise ERP logo"
              className="w-full h-full object-contain"
            />
          </div>
          <div>
            <div className="text-sm font-bold tracking-wide text-white uppercase leading-tight">
              Shiv Enterprise ERP
            </div>
            <div className="text-xs text-slate-300 leading-tight mt-0.5">
              Operations &amp; Financial Control Portal
            </div>
          </div>
        </div>

        {/* Center Hero Headline */}
        <div className="relative z-10 my-12 lg:my-0 max-w-xl space-y-4">
          <h1 className="text-3xl sm:text-[2.45rem] font-bold text-white tracking-tight leading-[1.15] text-balance">
            Unified command for work orders, ledgers, and site operations.
          </h1>
          <p className="text-sm text-slate-300 leading-relaxed max-w-lg">
            Sign in with your authorized email and password to manage electrical contracts, purchase
            orders, earnest money &amp; security deposits, vendor balances, labour wages, and
            audit-ready financial statements.
          </p>
        </div>

        {/* Bottom Footer: Module Highlights + Firm Contact & GSTIN */}
        <footer className="relative z-10 border-t border-white/15 pt-5 space-y-5">
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-6 gap-y-4">
            {FOOTER_MODULES.map((item) => (
              <div key={item.title} className="space-y-0.5">
                <div className="text-xs font-semibold text-white leading-snug">{item.title}</div>
                <div className="text-[11px] text-slate-400 leading-snug">{item.subtitle}</div>
              </div>
            ))}
          </div>

          <div className="pt-1 font-mono text-[11px] text-slate-400 tracking-wide leading-relaxed">
            Barthakur Mill Road, Ulubari, Guwahati - 781007 &middot; Email: hello@shiventerprise.org
            &middot; GSTIN: 18ASKPM4238N1Z4
          </div>
        </footer>
      </aside>

      {/* Right Sign-In Panel */}
      <main className="flex items-center justify-center p-6 sm:p-10 lg:p-14 bg-slate-50">
        <div className="w-full max-w-[420px] bg-white border border-slate-200/90 shadow-sm rounded-xl p-8 sm:p-9 space-y-6">
          <div className="border-b border-slate-100 pb-5 space-y-1.5">
            <h2 className="text-2xl font-bold tracking-tight text-slate-900">
              {isResetMode
                ? 'Set New Password'
                : is2faStep
                  ? 'Two-Factor Verification'
                  : isBootstrapMode
                    ? 'First-Run Admin Setup'
                    : 'Sign in to Workspace'}
            </h2>
            <p className="text-xs text-slate-500 leading-relaxed">
              {isResetMode
                ? 'Enter a new password (at least 8 characters) to restore workspace access.'
                : is2faStep
                  ? `Open Google Authenticator and enter the 6-digit code for ${pending2fa?.email || 'your account'}.`
                  : isBootstrapMode
                    ? 'Create your first administrator account below, or run the migration script to import existing records.'
                    : 'Enter your email address and password to continue.'}
            </p>
          </div>

          {isResetMode ? (
            <form onSubmit={handleCompleteReset} className="space-y-4">
              {error && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 leading-relaxed">
                  {error}
                </div>
              )}
              {notice && (
                <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-700 leading-relaxed">
                  {notice}
                </div>
              )}

              <div>
                <label
                  htmlFor="reset-new-password"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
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
                    className="w-full pl-9 pr-10 py-2.5 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label
                  htmlFor="reset-confirm-password"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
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
                    className="w-full pl-9 pr-3 py-2.5 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={completingReset}
                className="w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-[#1649f0] hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer"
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
                className="w-full text-center text-xs font-medium text-slate-500 hover:text-slate-800 cursor-pointer pt-1"
              >
                Back to Sign In
              </button>
            </form>
          ) : is2faStep ? (
            <form onSubmit={handleVerify2fa} className="space-y-4">
              {error && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 leading-relaxed">
                  {error}
                </div>
              )}

              <div className="p-3 rounded-lg bg-blue-50/70 border border-blue-200/80 flex items-center gap-2.5 text-xs text-blue-950">
                <ShieldCheck className="w-4 h-4 text-blue-700 shrink-0" />
                <span>
                  Google Authenticator is protecting this account. Enter the current 6-digit
                  verification code.
                </span>
              </div>

              <div>
                <label
                  htmlFor="login-totp-code"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  Authenticator Code
                </label>
                <input
                  id="login-totp-code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  autoFocus
                  required
                  maxLength={6}
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value.replace(/\D+/g, '').slice(0, 6))}
                  placeholder="000000"
                  className="w-full px-4 py-2.5 text-center font-mono text-lg tracking-[0.35em] bg-white border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-300 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>

              <button
                type="submit"
                disabled={verifying2fa || totpCode.length < 6}
                className="w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-[#1649f0] hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer"
              >
                <span>{verifying2fa ? 'Verifying...' : 'Verify & Sign In'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => void handleCancel2fa()}
                className="w-full text-center text-xs font-medium text-slate-500 hover:text-slate-800 cursor-pointer pt-1"
              >
                Use a different account
              </button>
            </form>
          ) : (
            <form onSubmit={handleSignIn} className="space-y-4">
              {error && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 leading-relaxed">
                  {error}
                </div>
              )}
              {notice && (
                <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-700 leading-relaxed">
                  {notice}
                </div>
              )}

              <div>
                <label
                  htmlFor="login-username"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  Email ID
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
                    placeholder="name@shiventerprise.org"
                    className="w-full pl-9 pr-3 py-2.5 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label
                    htmlFor="login-password"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Password
                  </label>
                  {!isBootstrapMode && (
                    <button
                      type="button"
                      onClick={handlePasswordReset}
                      disabled={resetting || signingIn}
                      className="text-xs font-medium text-blue-700 hover:text-blue-600 cursor-pointer disabled:opacity-50"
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
                    autoComplete={isBootstrapMode ? 'new-password' : 'current-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter your password"
                    className="w-full pl-9 pr-10 py-2.5 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {isBootstrapMode && (
                <div>
                  <label
                    htmlFor="login-confirm-password"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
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
                      className="w-full pl-9 pr-3 py-2.5 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                    />
                  </div>
                </div>
              )}

              <button
                type="submit"
                disabled={signingIn}
                className="w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-[#1649f0] hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer"
              >
                <span>
                  {signingIn
                    ? isBootstrapMode
                      ? 'Creating admin...'
                      : 'Signing in...'
                    : isBootstrapMode
                      ? 'Create Admin & Sign In'
                      : 'Continue'}
                </span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>
          )}

          <p className="text-xs text-slate-500 leading-relaxed pt-1">
            {IS_MARIADB_MODE
              ? 'Authorized workspace accounts and credentials are managed under Workspace Settings.'
              : 'Authorized account authentication required for cloud ledger sync.'}
          </p>
        </div>
      </main>
    </div>
  );
}
