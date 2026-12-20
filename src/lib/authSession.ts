import {
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
  type User as FirebaseUser,
} from 'firebase/auth';
import { IS_MARIADB_MODE } from './backendConfig';
import { auth } from './firebase';
import {
  apiRequest,
  registerUnauthorizedHandler,
  setMariaAuthToken,
} from './mariadbClient';

export interface AppUser {
  uid: string;
  email: string | null;
  emailVerified: boolean;
}

let currentMariaUser: AppUser | null = null;
let currentFirebaseUser: FirebaseUser | null = null;
let mariaSessionChecked = false;
let mariaRestorePromise: Promise<void> | null = null;
const mariaAuthListeners = new Set<(user: AppUser | null) => void>();

function emitMariaAuth() {
  for (const cb of mariaAuthListeners) {
    cb(currentMariaUser);
  }
}

registerUnauthorizedHandler(() => {
  setMariaAuthToken(null);
  currentMariaUser = null;
  mariaSessionChecked = true;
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

  return onAuthStateChanged(auth, (fbUser) => {
    currentFirebaseUser = fbUser;
    if (!fbUser) {
      cb(null);
      return;
    }
    cb({
      uid: fbUser.uid,
      email: fbUser.email,
      emailVerified: fbUser.emailVerified,
    });
  });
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

export async function signInAccount(email: string, password: string): Promise<void> {
  if (IS_MARIADB_MODE) {
    const res = await apiRequest<{ token: string; user: AppUser }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    setMariaAuthToken(res.token);
    currentMariaUser = res.user;
    mariaSessionChecked = true;
    emitMariaAuth();
    return;
  }

  await signInWithEmailAndPassword(auth, email, password);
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
