import {
  EmailAuthProvider,
  onAuthStateChanged,
  reauthenticateWithCredential,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
  type User as FirebaseUser,
} from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { IS_MARIADB_MODE } from './backendConfig';
import { auth, db } from './firebase';
import {
  apiRequest,
  registerUnauthorizedHandler,
  setMariaAuthToken,
} from './mariadbClient';
import {
  buildOtpAuthUri,
  generateTotpSecret,
  verifyTotpCodeBrowser,
} from './totpClient';

export interface AppUser {
  uid: string;
  email: string | null;
  emailVerified: boolean;
}

export interface Pending2faChallenge {
  mode: 'mariadb' | 'firebase';
  email: string;
}

let currentMariaUser: AppUser | null = null;
let currentFirebaseUser: FirebaseUser | null = null;
let mariaSessionChecked = false;
let mariaRestorePromise: Promise<void> | null = null;
const mariaAuthListeners = new Set<(user: AppUser | null) => void>();

let firebaseAuthReady = false;
let currentFirebaseAppUser: AppUser | null = null;
let firebaseUnsub: (() => void) | null = null;
const firebaseAuthListeners = new Set<(user: AppUser | null) => void>();
let verifiedFirebase2faUid: string | null = null;
let firebaseGateSeq = 0;

let pendingMaria2fa: { challengeToken: string; email: string } | null = null;
let pendingFirebase2fa: { uid: string; email: string; secret: string } | null = null;
const pending2faListeners = new Set<(pending: Pending2faChallenge | null) => void>();

export function getPending2faState(): Pending2faChallenge | null {
  if (pendingMaria2fa) {
    return { mode: 'mariadb', email: pendingMaria2fa.email };
  }
  if (pendingFirebase2fa) {
    return { mode: 'firebase', email: pendingFirebase2fa.email };
  }
  return null;
}

function emitPending2fa() {
  const state = getPending2faState();
  for (const cb of pending2faListeners) {
    cb(state);
  }
}

export function subscribePending2fa(
  cb: (pending: Pending2faChallenge | null) => void,
): () => void {
  pending2faListeners.add(cb);
  cb(getPending2faState());
  return () => {
    pending2faListeners.delete(cb);
  };
}

function emitMariaAuth() {
  for (const cb of mariaAuthListeners) {
    cb(currentMariaUser);
  }
}

function emitFirebaseAuth(user: AppUser | null) {
  currentFirebaseAppUser = user;
  firebaseAuthReady = true;
  for (const cb of firebaseAuthListeners) {
    cb(user);
  }
}

registerUnauthorizedHandler(() => {
  setMariaAuthToken(null);
  currentMariaUser = null;
  pendingMaria2fa = null;
  mariaSessionChecked = true;
  emitPending2fa();
  emitMariaAuth();
});

async function restoreMariaSession(): Promise<void> {
  if (mariaSessionChecked) {
    emitMariaAuth();
    return;
  }
  if (mariaRestorePromise) {
    return mariaRestorePromise;
  }
  mariaRestorePromise = (async () => {
    try {
      const res = await apiRequest<{ user: AppUser }>('/api/auth/me');
      currentMariaUser = res.user ?? null;
    } catch {
      currentMariaUser = null;
    } finally {
      mariaSessionChecked = true;
      mariaRestorePromise = null;
      emitMariaAuth();
    }
  })();
  return mariaRestorePromise;
}

async function resolveFirebaseUserGate(fbUser: FirebaseUser | null): Promise<void> {
  const seq = ++firebaseGateSeq;
  currentFirebaseUser = fbUser;

  if (!fbUser) {
    verifiedFirebase2faUid = null;
    pendingFirebase2fa = null;
    emitPending2fa();
    emitFirebaseAuth(null);
    return;
  }

  if (verifiedFirebase2faUid === fbUser.uid) {
    pendingFirebase2fa = null;
    emitPending2fa();
    emitFirebaseAuth({
      uid: fbUser.uid,
      email: fbUser.email,
      emailVerified: fbUser.emailVerified,
    });
    return;
  }

  if (pendingFirebase2fa && pendingFirebase2fa.uid === fbUser.uid) {
    emitPending2fa();
    emitFirebaseAuth(null);
    return;
  }

  try {
    const snap = await getDoc(doc(db, 'userSecurity', fbUser.uid));
    if (seq !== firebaseGateSeq) return;
    if (snap.exists()) {
      const data = snap.data();
      const totpEnabled = data?.totpEnabled === true;
      const totpSecret = typeof data?.totpSecret === 'string' ? data.totpSecret.trim() : '';
      if (totpEnabled && totpSecret.length >= 16) {
        pendingFirebase2fa = {
          uid: fbUser.uid,
          email: fbUser.email || '',
          secret: totpSecret,
        };
        emitPending2fa();
        emitFirebaseAuth(null);
        return;
      }
    }
  } catch {
    if (seq !== firebaseGateSeq) return;
  }

  verifiedFirebase2faUid = fbUser.uid;
  pendingFirebase2fa = null;
  emitPending2fa();
  emitFirebaseAuth({
    uid: fbUser.uid,
    email: fbUser.email,
    emailVerified: fbUser.emailVerified,
  });
}

function ensureFirebaseAuthListener() {
  if (firebaseUnsub) return;
  firebaseUnsub = onAuthStateChanged(auth, (fbUser) => {
    void resolveFirebaseUserGate(fbUser);
  });
}

export function subscribeAuthSession(cb: (user: AppUser | null) => void): () => void {
  if (IS_MARIADB_MODE) {
    mariaAuthListeners.add(cb);
    if (mariaSessionChecked) {
      cb(currentMariaUser);
    } else {
      void restoreMariaSession();
    }
    return () => {
      mariaAuthListeners.delete(cb);
    };
  }

  firebaseAuthListeners.add(cb);
  ensureFirebaseAuthListener();
  if (firebaseAuthReady) {
    cb(currentFirebaseAppUser);
  }
  return () => {
    firebaseAuthListeners.delete(cb);
  };
}

export function isCurrentUserVerified(): boolean {
  if (IS_MARIADB_MODE) {
    return Boolean(currentMariaUser?.emailVerified);
  }
  return Boolean(auth.currentUser?.emailVerified);
}

export async function getMariaAuthStatus(): Promise<{ hasUsers: boolean }> {
  return apiRequest<{ hasUsers: boolean }>('/api/auth/status');
}

export async function signInAccount(
  email: string,
  password: string,
): Promise<{ requires2fa: boolean }> {
  if (IS_MARIADB_MODE) {
    const res = await apiRequest<{
      requires2fa?: boolean;
      challengeToken?: string;
      email?: string;
      token?: string;
      user?: AppUser;
    }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });

    if (res.requires2fa && res.challengeToken) {
      pendingMaria2fa = {
        challengeToken: res.challengeToken,
        email: res.email || email,
      };
      emitPending2fa();
      return { requires2fa: true };
    }

    if (!res.token || !res.user) {
      throw new Error('Unexpected authentication response from server.');
    }

    pendingMaria2fa = null;
    setMariaAuthToken(res.token);
    currentMariaUser = res.user;
    mariaSessionChecked = true;
    emitPending2fa();
    emitMariaAuth();
    return { requires2fa: false };
  }

  const cred = await signInWithEmailAndPassword(auth, email, password);
  await resolveFirebaseUserGate(cred.user);
  return { requires2fa: Boolean(pendingFirebase2fa) };
}

export async function verifySignIn2fa(code: string): Promise<void> {
  const cleanedCode = code.replace(/[\s-]+/g, '').trim();
  if (!/^\d{6}$/.test(cleanedCode)) {
    throw new Error('Please enter the 6-digit code from Google Authenticator.');
  }

  if (IS_MARIADB_MODE) {
    if (!pendingMaria2fa) {
      throw new Error('2FA verification session expired. Please sign in again.');
    }
    const res = await apiRequest<{ token: string; user: AppUser }>('/api/auth/login/2fa', {
      method: 'POST',
      body: JSON.stringify({
        challengeToken: pendingMaria2fa.challengeToken,
        code: cleanedCode,
      }),
    });
    pendingMaria2fa = null;
    setMariaAuthToken(res.token);
    currentMariaUser = res.user;
    mariaSessionChecked = true;
    emitPending2fa();
    emitMariaAuth();
    return;
  }

  if (!pendingFirebase2fa || !currentFirebaseUser) {
    throw new Error('2FA verification session expired. Please sign in again.');
  }
  const ok = await verifyTotpCodeBrowser(pendingFirebase2fa.secret, cleanedCode);
  if (!ok) {
    throw new Error(
      'Invalid 6-digit Google Authenticator code. Confirm your device time is synced and try again.',
    );
  }

  verifiedFirebase2faUid = pendingFirebase2fa.uid;
  pendingFirebase2fa = null;
  emitPending2fa();
  emitFirebaseAuth({
    uid: currentFirebaseUser.uid,
    email: currentFirebaseUser.email,
    emailVerified: currentFirebaseUser.emailVerified,
  });
}

export async function cancelPending2fa(): Promise<void> {
  pendingMaria2fa = null;
  pendingFirebase2fa = null;
  verifiedFirebase2faUid = null;
  emitPending2fa();
  if (!IS_MARIADB_MODE && auth.currentUser) {
    await signOut(auth);
  }
}

export async function get2faStatus(): Promise<{ enabled: boolean }> {
  if (IS_MARIADB_MODE) {
    return apiRequest<{ enabled: boolean }>('/api/auth/2fa/status');
  }
  const user = auth.currentUser;
  if (!user) return { enabled: false };
  const snap = await getDoc(doc(db, 'userSecurity', user.uid));
  return {
    enabled: Boolean(
      snap.exists() &&
        snap.data()?.totpEnabled === true &&
        typeof snap.data()?.totpSecret === 'string' &&
        snap.data()!.totpSecret.length >= 16,
    ),
  };
}

export async function begin2faSetup(
  fallbackEmail?: string,
): Promise<{ secret: string; otpauthUrl: string }> {
  if (IS_MARIADB_MODE) {
    return apiRequest<{ secret: string; otpauthUrl: string }>('/api/auth/2fa/setup', {
      method: 'POST',
      body: JSON.stringify({}),
    });
  }

  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in first.');
  }
  if (!user.emailVerified) {
    throw new Error('Verify your email address first before enabling two-factor authentication.');
  }
  const snap = await getDoc(doc(db, 'userSecurity', user.uid));
  if (snap.exists() && snap.data()?.totpEnabled === true) {
    throw new Error(
      'Google Authenticator 2FA is already enabled. Disable it first before generating a new key.',
    );
  }

  const secret = generateTotpSecret();
  const accountEmail = user.email || fallbackEmail || 'admin@shiventerprise.org';
  const otpauthUrl = buildOtpAuthUri(accountEmail, secret, 'Shiv Enterprise ERP');
  return { secret, otpauthUrl };
}

export async function confirm2faSetup(secret: string, code: string): Promise<void> {
  const cleanedCode = code.replace(/[\s-]+/g, '').trim();
  if (!/^\d{6}$/.test(cleanedCode)) {
    throw new Error('Enter the 6-digit verification code from Google Authenticator.');
  }

  if (IS_MARIADB_MODE) {
    await apiRequest<{ ok: boolean; enabled: boolean }>('/api/auth/2fa/verify-setup', {
      method: 'POST',
      body: JSON.stringify({ code: cleanedCode }),
    });
    return;
  }

  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in first.');
  }
  if (!user.emailVerified) {
    throw new Error('Verify your email address first before enabling two-factor authentication.');
  }

  const ok = await verifyTotpCodeBrowser(secret, cleanedCode);
  if (!ok) {
    throw new Error(
      'Invalid 6-digit verification code. Scan the QR code in Google Authenticator and enter the current code.',
    );
  }

  const secRef = doc(db, 'userSecurity', user.uid);
  const existingSnap = await getDoc(secRef);
  if (existingSnap.exists()) {
    await updateDoc(secRef, {
      totpEnabled: true,
      totpSecret: secret,
      updatedAt: serverTimestamp(),
    });
  } else {
    await setDoc(secRef, {
      ownerId: user.uid,
      totpEnabled: true,
      totpSecret: secret,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }
  verifiedFirebase2faUid = user.uid;
}

export async function disable2fa(currentPassword: string, code: string): Promise<void> {
  const cleanedCode = code.replace(/[\s-]+/g, '').trim();
  if (!currentPassword) {
    throw new Error('Please enter your current password.');
  }
  if (!/^\d{6}$/.test(cleanedCode)) {
    throw new Error('Please enter the current 6-digit code from Google Authenticator.');
  }

  if (IS_MARIADB_MODE) {
    await apiRequest<{ ok: boolean; enabled: boolean }>('/api/auth/2fa/disable', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, code: cleanedCode }),
    });
    return;
  }

  const user = auth.currentUser;
  if (!user || !user.email) {
    throw new Error('Please sign in first.');
  }
  if (!user.emailVerified) {
    throw new Error('Verify your email address first before changing security settings.');
  }

  try {
    const credential = EmailAuthProvider.credential(user.email, currentPassword);
    await reauthenticateWithCredential(user, credential);
  } catch {
    throw new Error('Current password is incorrect.');
  }

  const secRef = doc(db, 'userSecurity', user.uid);
  const snap = await getDoc(secRef);
  const activeSecret = snap.exists() ? String(snap.data()?.totpSecret ?? '').trim() : '';
  if (!snap.exists() || snap.data()?.totpEnabled !== true || !activeSecret) {
    throw new Error('Two-factor authentication is not currently enabled.');
  }

  const ok = await verifyTotpCodeBrowser(activeSecret, cleanedCode);
  if (!ok) {
    throw new Error('Invalid 6-digit Google Authenticator code.');
  }

  await updateDoc(secRef, {
    totpEnabled: false,
    totpSecret: '',
    updatedAt: serverTimestamp(),
  });
}

export async function bootstrapMariaAccount(email: string, password: string): Promise<void> {
  const res = await apiRequest<{ token: string; user: AppUser }>('/api/auth/bootstrap', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
  setMariaAuthToken(res.token);
  currentMariaUser = res.user;
  mariaSessionChecked = true;
  emitMariaAuth();
}

export async function requestPasswordReset(email: string): Promise<string> {
  if (IS_MARIADB_MODE) {
    const res = await apiRequest<{ ok: boolean; message?: string }>('/api/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email }),
    });
    return (
      res?.message ||
      `Password reset instructions sent to ${email} (if registered).`
    );
  }
  await sendPasswordResetEmail(auth, email);
  return `Password reset email sent to ${email} (if registered).`;
}

export async function completeMariaPasswordReset(
  token: string,
  newPassword: string,
): Promise<string> {
  const res = await apiRequest<{ ok: boolean; message?: string }>('/api/auth/reset-password', {
    method: 'POST',
    body: JSON.stringify({ token, newPassword }),
  });
  return (
    res?.message ||
    'Password updated successfully. You can now sign in with your new password.'
  );
}

export async function changeMariaPassword(
  currentPassword: string,
  newPassword: string,
): Promise<void> {
  await apiRequest<{ ok: boolean }>('/api/auth/change-password', {
    method: 'POST',
    body: JSON.stringify({ currentPassword, newPassword }),
  });
}

export async function sendVerificationForCurrentUser(): Promise<void> {
  if (IS_MARIADB_MODE || !currentFirebaseUser) return;
  await sendEmailVerification(currentFirebaseUser);
}

export async function reloadCurrentUser(): Promise<AppUser | null> {
  if (IS_MARIADB_MODE) {
    return currentMariaUser;
  }
  if (!auth.currentUser) return null;
  await auth.currentUser.reload();
  await auth.currentUser.getIdToken(true);
  currentFirebaseUser = auth.currentUser;
  return {
    uid: auth.currentUser.uid,
    email: auth.currentUser.email,
    emailVerified: auth.currentUser.emailVerified,
  };
}

export async function signOutAccount(): Promise<void> {
  pendingMaria2fa = null;
  pendingFirebase2fa = null;
  verifiedFirebase2faUid = null;
  emitPending2fa();

  if (IS_MARIADB_MODE) {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // Clear local session state even if server call fails
    }
    setMariaAuthToken(null);
    currentMariaUser = null;
    mariaSessionChecked = true;
    emitMariaAuth();
    return;
  }
  await signOut(auth);
}
