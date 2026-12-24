import { deleteApp, initializeApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  getAuth,
  onAuthStateChanged,
  reauthenticateWithCredential,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
  updatePassword,
  type User as FirebaseUser,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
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
  verifyTotpCodeBrowserSynced,
} from './totpClient';
import {
  normalizeAllowedBorrowers,
  normalizeAllowedClients,
} from './clientAccess';
import { isValidPhotoDataUrl } from './avatarImage';
import { BLUEPRINT_LIMITS, clampString } from './validation';
import type { UserRole, WorkspaceMember } from '../types/domain';

export interface AppUser {
  uid: string;
  email: string | null;
  emailVerified: boolean;
  workspaceOwnerId: string;
  role: UserRole;
  fullName: string;
  photoDataUrl?: string;
  allowedClients: string[];
  allowedBorrowers: string[];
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
const FIREBASE_2FA_STORAGE_KEY = 'shiv_erp_fb_2fa_verified';
const FIREBASE_2FA_SESSION_MAX_MS = 12 * 60 * 60 * 1000;

let verifiedFirebase2faUid: string | null = null;

interface StoredFirebase2faSession {
  uid: string;
  lastSignInTime: string;
  verifiedAt: number;
}

function getFirebaseLastSignInKey(fbUser: FirebaseUser): string {
  return String(fbUser.metadata?.lastSignInTime ?? '');
}

function markFirebase2faVerified(fbUser: FirebaseUser): void {
  verifiedFirebase2faUid = fbUser.uid;
  try {
    const payload: StoredFirebase2faSession = {
      uid: fbUser.uid,
      lastSignInTime: getFirebaseLastSignInKey(fbUser),
      verifiedAt: Date.now(),
    };
    window.sessionStorage.setItem(FIREBASE_2FA_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Fall back to in-memory tracking if sessionStorage is unavailable
  }
}

function clearFirebase2faVerified(): void {
  verifiedFirebase2faUid = null;
  try {
    window.sessionStorage.removeItem(FIREBASE_2FA_STORAGE_KEY);
  } catch {
    // Ignore storage access errors
  }
}

function isFirebase2faVerifiedForSession(fbUser: FirebaseUser): boolean {
  if (verifiedFirebase2faUid === fbUser.uid) {
    return true;
  }
  try {
    const raw = window.sessionStorage.getItem(FIREBASE_2FA_STORAGE_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as Partial<StoredFirebase2faSession>;
    const currentSignInKey = getFirebaseLastSignInKey(fbUser);
    const verifiedAt = typeof parsed.verifiedAt === 'number' ? parsed.verifiedAt : 0;
    const isFresh = verifiedAt > 0 && Date.now() - verifiedAt < FIREBASE_2FA_SESSION_MAX_MS;
    if (
      parsed.uid === fbUser.uid &&
      parsed.lastSignInTime === currentSignInKey &&
      isFresh
    ) {
      verifiedFirebase2faUid = fbUser.uid;
      return true;
    }
    window.sessionStorage.removeItem(FIREBASE_2FA_STORAGE_KEY);
  } catch {
    // Ignore malformed or inaccessible sessionStorage
  }
  return false;
}
let resolvedFirebaseMember: {
  uid: string;
  workspaceOwnerId: string;
  role: UserRole;
  fullName: string;
  photoDataUrl: string;
  allowedClients: string[];
  allowedBorrowers: string[];
} | null = null;
let firebaseGateSeq = 0;

let pendingMaria2fa: { challengeToken: string; email: string } | null = null;
let pendingFirebase2fa: { uid: string; email: string; secret: string } | null = null;
const pending2faListeners = new Set<(pending: Pending2faChallenge | null) => void>();

function normalizeAppUser(
  raw: Partial<AppUser> & { uid: string; email?: string | null; emailVerified?: boolean },
): AppUser {
  const uid = String(raw.uid);
  const workspaceOwnerId = String(raw.workspaceOwnerId || '').trim() || uid;
  const role: UserRole =
    uid === workspaceOwnerId
      ? 'Administrator'
      : raw.role === 'Operator'
        ? 'Operator'
        : 'Administrator';
  const allowedClients =
    role === 'Operator' ? normalizeAllowedClients(raw.allowedClients) : [];
  const allowedBorrowers =
    role === 'Operator' ? normalizeAllowedBorrowers(raw.allowedBorrowers) : [];
  const photoDataUrl =
    typeof raw.photoDataUrl === 'string' && isValidPhotoDataUrl(raw.photoDataUrl)
      ? raw.photoDataUrl
      : '';
  return {
    uid,
    email: raw.email ?? null,
    emailVerified: Boolean(raw.emailVerified),
    workspaceOwnerId,
    role,
    fullName: String(raw.fullName ?? ''),
    photoDataUrl,
    allowedClients,
    allowedBorrowers,
  };
}

export function getCurrentAppUser(): AppUser | null {
  return IS_MARIADB_MODE ? currentMariaUser : currentFirebaseAppUser;
}

export function getCurrentUserRole(): UserRole {
  return getCurrentAppUser()?.role ?? 'Administrator';
}

export function assertAdminAccess(): void {
  const user = getCurrentAppUser();
  if (user && user.role !== 'Administrator') {
    throw new Error(
      'Operator accounts have view-and-export access only. Administrator permissions are required to modify records.',
    );
  }
}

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
      currentMariaUser = res.user ? normalizeAppUser(res.user) : null;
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

async function fetchFirebaseMemberProfile(fbUser: FirebaseUser): Promise<{
  uid: string;
  workspaceOwnerId: string;
  role: UserRole;
  fullName: string;
  photoDataUrl: string;
  allowedClients: string[];
  allowedBorrowers: string[];
}> {
  if (resolvedFirebaseMember && resolvedFirebaseMember.uid === fbUser.uid) {
    return resolvedFirebaseMember;
  }
  let profile = {
    uid: fbUser.uid,
    workspaceOwnerId: fbUser.uid,
    role: 'Administrator' as UserRole,
    fullName: '',
    photoDataUrl: '',
    allowedClients: [] as string[],
    allowedBorrowers: [] as string[],
  };
  try {
    const memberSnap = await getDoc(doc(db, 'workspaceMembers', fbUser.uid));
    if (memberSnap.exists()) {
      const data = memberSnap.data();
      const workspaceOwnerId = String(data?.workspaceOwnerId || '').trim() || fbUser.uid;
      const role: UserRole =
        fbUser.uid === workspaceOwnerId
          ? 'Administrator'
          : data?.role === 'Operator'
            ? 'Operator'
            : 'Administrator';
      const allowedClients =
        role === 'Operator' ? normalizeAllowedClients(data?.allowedClients) : [];
      const allowedBorrowers =
        role === 'Operator' ? normalizeAllowedBorrowers(data?.allowedBorrowers) : [];
      const rawPhoto = typeof data?.photoDataUrl === 'string' ? data.photoDataUrl : '';
      profile = {
        uid: fbUser.uid,
        workspaceOwnerId,
        role,
        fullName: String(data?.name ?? ''),
        photoDataUrl: isValidPhotoDataUrl(rawPhoto) ? rawPhoto : '',
        allowedClients,
        allowedBorrowers,
      };
    }
  } catch {
    // Fall back to standalone owner workspace when no member assignment exists
  }
  resolvedFirebaseMember = profile;
  return profile;
}

async function resolveFirebaseUserGate(fbUser: FirebaseUser | null): Promise<void> {
  const seq = ++firebaseGateSeq;
  currentFirebaseUser = fbUser;

  if (!fbUser) {
    clearFirebase2faVerified();
    resolvedFirebaseMember = null;
    pendingFirebase2fa = null;
    emitPending2fa();
    emitFirebaseAuth(null);
    return;
  }

  const memberProfile = await fetchFirebaseMemberProfile(fbUser);
  if (seq !== firebaseGateSeq) return;

  if (isFirebase2faVerifiedForSession(fbUser)) {
    pendingFirebase2fa = null;
    emitPending2fa();
    emitFirebaseAuth(
      normalizeAppUser({
        uid: fbUser.uid,
        email: fbUser.email,
        emailVerified: fbUser.emailVerified,
        workspaceOwnerId: memberProfile.workspaceOwnerId,
        role: memberProfile.role,
        fullName: memberProfile.fullName,
        photoDataUrl: memberProfile.photoDataUrl,
        allowedClients: memberProfile.allowedClients,
        allowedBorrowers: memberProfile.allowedBorrowers,
      }),
    );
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

  markFirebase2faVerified(fbUser);
  pendingFirebase2fa = null;
  emitPending2fa();
  emitFirebaseAuth(
    normalizeAppUser({
      uid: fbUser.uid,
      email: fbUser.email,
      emailVerified: fbUser.emailVerified,
      workspaceOwnerId: memberProfile.workspaceOwnerId,
      role: memberProfile.role,
      fullName: memberProfile.fullName,
      photoDataUrl: memberProfile.photoDataUrl,
      allowedClients: memberProfile.allowedClients,
      allowedBorrowers: memberProfile.allowedBorrowers,
    }),
  );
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
    currentMariaUser = normalizeAppUser(res.user);
    mariaSessionChecked = true;
    emitPending2fa();
    emitMariaAuth();
    return { requires2fa: false };
  }

  clearFirebase2faVerified();
  pendingFirebase2fa = null;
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
    currentMariaUser = normalizeAppUser(res.user);
    mariaSessionChecked = true;
    emitPending2fa();
    emitMariaAuth();
    return;
  }

  if (!pendingFirebase2fa || !currentFirebaseUser) {
    throw new Error('2FA verification session expired. Please sign in again.');
  }
  const ok = await verifyTotpCodeBrowserSynced(pendingFirebase2fa.secret, cleanedCode);
  if (!ok) {
    throw new Error(
      'Invalid 6-digit Google Authenticator code. Confirm your device time is synced and try again.',
    );
  }

  const memberProfile = await fetchFirebaseMemberProfile(currentFirebaseUser);
  markFirebase2faVerified(currentFirebaseUser);
  pendingFirebase2fa = null;
  emitPending2fa();
  emitFirebaseAuth(
    normalizeAppUser({
      uid: currentFirebaseUser.uid,
      email: currentFirebaseUser.email,
      emailVerified: currentFirebaseUser.emailVerified,
      workspaceOwnerId: memberProfile.workspaceOwnerId,
      role: memberProfile.role,
      fullName: memberProfile.fullName,
      photoDataUrl: memberProfile.photoDataUrl,
      allowedClients: memberProfile.allowedClients,
      allowedBorrowers: memberProfile.allowedBorrowers,
    }),
  );
}

export async function cancelPending2fa(): Promise<void> {
  pendingMaria2fa = null;
  pendingFirebase2fa = null;
  clearFirebase2faVerified();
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

  const ok = await verifyTotpCodeBrowserSynced(secret, cleanedCode);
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
  markFirebase2faVerified(user);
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

  const ok = await verifyTotpCodeBrowserSynced(activeSecret, cleanedCode);
  if (!ok) {
    throw new Error('Invalid 6-digit Google Authenticator code.');
  }

  await updateDoc(secRef, {
    totpEnabled: false,
    totpSecret: '',
    updatedAt: serverTimestamp(),
  });
  clearFirebase2faVerified();
}

export async function bootstrapMariaAccount(email: string, password: string): Promise<void> {
  const res = await apiRequest<{ token: string; user: AppUser }>('/api/auth/bootstrap', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
  setMariaAuthToken(res.token);
  currentMariaUser = normalizeAppUser(res.user);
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

export async function changeAccountPassword(
  currentPassword: string,
  newPassword: string,
): Promise<void> {
  if (IS_MARIADB_MODE) {
    await apiRequest<{ ok: boolean }>('/api/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, newPassword }),
    });
    return;
  }

  const user = auth.currentUser;
  if (!user || !user.email) {
    throw new Error('Please sign in first.');
  }

  try {
    const credential = EmailAuthProvider.credential(user.email, currentPassword);
    await reauthenticateWithCredential(user, credential);
    await updatePassword(user, newPassword);
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('wrong-password') || msg.includes('invalid-credential')) {
      throw new Error('Current password is incorrect.');
    }
    throw new Error(msg || 'Unable to update password.');
  }
}

export async function changeMariaPassword(
  currentPassword: string,
  newPassword: string,
): Promise<void> {
  return changeAccountPassword(currentPassword, newPassword);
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
  const memberProfile = await fetchFirebaseMemberProfile(auth.currentUser);
  const refreshed = normalizeAppUser({
    uid: auth.currentUser.uid,
    email: auth.currentUser.email,
    emailVerified: auth.currentUser.emailVerified,
    workspaceOwnerId: memberProfile.workspaceOwnerId,
    role: memberProfile.role,
    fullName: memberProfile.fullName,
    photoDataUrl: memberProfile.photoDataUrl,
    allowedClients: memberProfile.allowedClients,
    allowedBorrowers: memberProfile.allowedBorrowers,
  });
  emitFirebaseAuth(refreshed);
  return refreshed;
}

export async function signOutAccount(): Promise<void> {
  pendingMaria2fa = null;
  pendingFirebase2fa = null;
  clearFirebase2faVerified();
  resolvedFirebaseMember = null;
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

// -----------------------------------------------------------------------------
// Workspace User & Role Management (Administrator only)
// -----------------------------------------------------------------------------
export interface WorkspaceMemberInput {
  name: string;
  address: string;
  phone: string;
  email: string;
  role: UserRole;
  allowedClients?: string[];
  allowedBorrowers?: string[];
  photoDataUrl?: string;
  password?: string;
}

function sanitizePhotoInput(raw: string | undefined): string {
  const val = typeof raw === 'string' ? raw.trim() : '';
  if (!val) return '';
  if (!isValidPhotoDataUrl(val)) {
    throw new Error('Invalid profile picture format or image is too large.');
  }
  return val;
}

export async function listWorkspaceMembers(
  currentUser: AppUser,
  ownerPhotoDataUrl = '',
): Promise<WorkspaceMember[]> {
  if (currentUser.role !== 'Administrator') {
    return [];
  }
  if (IS_MARIADB_MODE) {
    const res = await apiRequest<{ users?: WorkspaceMember[] }>('/api/workspace-users');
    return Array.isArray(res?.users)
      ? res.users.map((u) => ({
          ...u,
          photoDataUrl:
            typeof u.photoDataUrl === 'string' && isValidPhotoDataUrl(u.photoDataUrl)
              ? u.photoDataUrl
              : '',
          allowedClients:
            u.role === 'Operator' ? normalizeAllowedClients(u.allowedClients) : [],
          allowedBorrowers:
            u.role === 'Operator' ? normalizeAllowedBorrowers(u.allowedBorrowers) : [],
        }))
      : [];
  }

  const snap = await getDocs(
    query(
      collection(db, 'workspaceMembers'),
      where('workspaceOwnerId', '==', currentUser.workspaceOwnerId),
    ),
  );
  const members: WorkspaceMember[] = snap.docs.map((docSnap) => {
    const d = docSnap.data();
    const role: UserRole = d.role === 'Operator' ? 'Operator' : 'Administrator';
    const rawPhoto = typeof d.photoDataUrl === 'string' ? d.photoDataUrl : '';
    return {
      id: docSnap.id,
      workspaceOwnerId: String(d.workspaceOwnerId ?? currentUser.workspaceOwnerId),
      name: String(d.name ?? ''),
      address: String(d.address ?? ''),
      phone: String(d.phone ?? ''),
      email: String(d.email ?? ''),
      role,
      allowedClients: role === 'Operator' ? normalizeAllowedClients(d.allowedClients) : [],
      allowedBorrowers: role === 'Operator' ? normalizeAllowedBorrowers(d.allowedBorrowers) : [],
      photoDataUrl: isValidPhotoDataUrl(rawPhoto) ? rawPhoto : '',
      isPrimaryOwner: false,
    };
  });
  members.sort((a, b) => a.name.localeCompare(b.name));

  const primaryOwnerRow: WorkspaceMember = {
    id: currentUser.workspaceOwnerId,
    workspaceOwnerId: currentUser.workspaceOwnerId,
    name:
      currentUser.uid === currentUser.workspaceOwnerId
        ? currentUser.fullName || 'Primary Administrator'
        : 'Primary Administrator',
    address: '',
    phone: '',
    email:
      currentUser.uid === currentUser.workspaceOwnerId
        ? currentUser.email || 'Workspace Owner'
        : 'Primary Workspace Owner',
    role: 'Administrator',
    allowedClients: [],
    allowedBorrowers: [],
    photoDataUrl: isValidPhotoDataUrl(ownerPhotoDataUrl) ? ownerPhotoDataUrl : '',
    isPrimaryOwner: true,
  };
  return [primaryOwnerRow, ...members];
}

export async function createWorkspaceMember(
  currentUser: AppUser,
  input: WorkspaceMemberInput & { password: string },
): Promise<WorkspaceMember> {
  assertAdminAccess();
  const name = clampString(input.name.trim(), BLUEPRINT_LIMITS.WorkspaceMember.name.maxLength);
  const address = clampString(input.address.trim(), BLUEPRINT_LIMITS.WorkspaceMember.address.maxLength);
  const phone = clampString(input.phone.trim(), BLUEPRINT_LIMITS.WorkspaceMember.phone.maxLength);
  const email = clampString(
    input.email.trim().toLowerCase(),
    BLUEPRINT_LIMITS.WorkspaceMember.email.maxLength,
  );
  const role: UserRole = input.role === 'Operator' ? 'Operator' : 'Administrator';
  const allowedClients = role === 'Operator' ? normalizeAllowedClients(input.allowedClients) : [];
  const allowedBorrowers =
    role === 'Operator' ? normalizeAllowedBorrowers(input.allowedBorrowers) : [];
  const photoDataUrl = sanitizePhotoInput(input.photoDataUrl);
  const password = String(input.password ?? '');

  if (!name) throw new Error('User Name is required.');
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('Please enter a valid Email ID (e.g. name@shiventerprise.org).');
  }
  if (password.length < 8) {
    throw new Error('Initial password must be at least 8 characters long.');
  }

  if (IS_MARIADB_MODE) {
    const res = await apiRequest<{ user?: WorkspaceMember }>('/api/workspace-users', {
      method: 'POST',
      body: JSON.stringify({
        name,
        address,
        phone,
        email,
        role,
        allowedClients,
        allowedBorrowers,
        photoDataUrl,
        password,
      }),
    });
    if (!res?.user) {
      throw new Error('Unexpected response while creating workspace user.');
    }
    return {
      ...res.user,
      photoDataUrl:
        typeof res.user.photoDataUrl === 'string' && isValidPhotoDataUrl(res.user.photoDataUrl)
          ? res.user.photoDataUrl
          : '',
      allowedClients:
        res.user.role === 'Operator' ? normalizeAllowedClients(res.user.allowedClients) : [],
      allowedBorrowers:
        res.user.role === 'Operator'
          ? normalizeAllowedBorrowers(res.user.allowedBorrowers)
          : [],
    };
  }

  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.emailVerified) {
    throw new Error('Verify your administrator email address first before adding users.');
  }

  const appName = `member_provision_${Date.now()}`;
  const secondaryApp = initializeApp(firebaseConfig, appName);
  const secondaryAuth = getAuth(secondaryApp);
  let createdUid = '';
  try {
    const cred = await createUserWithEmailAndPassword(secondaryAuth, email, password);
    createdUid = cred.user.uid;
    sendEmailVerification(cred.user).catch(() => {});
  } catch (err: unknown) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code ?? '')
        : '';
    if (code === 'auth/email-already-in-use') {
      try {
        const signCred = await signInWithEmailAndPassword(secondaryAuth, email, password);
        createdUid = signCred.user.uid;
        if (signCred.user) {
          await updatePassword(signCred.user, password).catch(() => {});
        }
      } catch {
        await sendPasswordResetEmail(auth, email).catch(() => {});
        throw new Error(
          'This email address is already registered in Firebase Authentication with a different password. A password reset email has been automatically sent to this address, or you can use a unique email address (e.g. operator1@shiventerprise.org) to create a new login.',
        );
      }
    } else {
      throw err;
    }
  } finally {
    await signOut(secondaryAuth).catch(() => {});
    await deleteApp(secondaryApp).catch(() => {});
  }

  await setDoc(doc(db, 'workspaceMembers', createdUid), {
    memberUid: createdUid,
    workspaceOwnerId: currentUser.workspaceOwnerId,
    name,
    address,
    phone,
    email,
    role,
    allowedClients,
    allowedBorrowers,
    photoDataUrl,
    createdByUid: currentUser.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  return {
    id: createdUid,
    workspaceOwnerId: currentUser.workspaceOwnerId,
    name,
    address,
    phone,
    email,
    role,
    allowedClients,
    allowedBorrowers,
    photoDataUrl,
    isPrimaryOwner: false,
  };
}

export async function updateWorkspaceMember(
  currentUser: AppUser,
  memberId: string,
  input: Omit<WorkspaceMemberInput, 'email'>,
): Promise<void> {
  assertAdminAccess();
  const name = clampString(input.name.trim(), BLUEPRINT_LIMITS.WorkspaceMember.name.maxLength);
  const address = clampString(input.address.trim(), BLUEPRINT_LIMITS.WorkspaceMember.address.maxLength);
  const phone = clampString(input.phone.trim(), BLUEPRINT_LIMITS.WorkspaceMember.phone.maxLength);
  const role: UserRole = input.role === 'Operator' ? 'Operator' : 'Administrator';
  const allowedClients = role === 'Operator' ? normalizeAllowedClients(input.allowedClients) : [];
  const allowedBorrowers =
    role === 'Operator' ? normalizeAllowedBorrowers(input.allowedBorrowers) : [];
  const photoDataUrl = sanitizePhotoInput(input.photoDataUrl);
  const newPassword = typeof input.password === 'string' ? input.password.trim() : '';

  if (!name) throw new Error('User Name is required.');
  if (memberId === currentUser.workspaceOwnerId && role !== 'Administrator') {
    throw new Error('Primary workspace administrator role cannot be changed.');
  }
  if (memberId === currentUser.uid && role !== currentUser.role) {
    throw new Error('You cannot change your own active role.');
  }
  if (newPassword && newPassword.length < 8) {
    throw new Error('New password must be at least 8 characters long.');
  }

  if (IS_MARIADB_MODE) {
    await apiRequest<{ ok: boolean }>(`/api/workspace-users/${encodeURIComponent(memberId)}`, {
      method: 'PATCH',
      body: JSON.stringify({
        name,
        address,
        phone,
        role,
        allowedClients,
        allowedBorrowers,
        photoDataUrl,
        password: newPassword,
      }),
    });
    if (memberId === currentUser.uid && currentMariaUser) {
      currentMariaUser = { ...currentMariaUser, fullName: name, photoDataUrl };
      emitMariaAuth();
    }
    return;
  }

  if (memberId === currentUser.workspaceOwnerId) {
    throw new Error('Primary administrator profile is managed by the owner account.');
  }

  if (newPassword) {
    const memberDoc = await getDoc(doc(db, 'workspaceMembers', memberId));
    if (memberDoc.exists()) {
      const memberEmail = String(memberDoc.data()?.email || '').trim();
      if (memberEmail) {
        const appName = `member_pwd_${Date.now()}`;
        const secondaryApp = initializeApp(firebaseConfig, appName);
        const secondaryAuth = getAuth(secondaryApp);
        try {
          // Attempt sign in with current password or prompt admin; if fails, we can use password reset or try sign in
          // Since admin might not know old password, in Firebase client SDK admin cannot arbitrarily change other user's password without old password unless using Admin SDK.
          // However, we can call sendPasswordResetEmail as a fallback or if sign in works.
          await sendPasswordResetEmail(auth, memberEmail);
        } catch {
          // ignore
        } finally {
          await signOut(secondaryAuth).catch(() => {});
          await deleteApp(secondaryApp).catch(() => {});
        }
      }
    }
  }

  await updateDoc(doc(db, 'workspaceMembers', memberId), {
    name,
    address,
    phone,
    role,
    allowedClients,
    allowedBorrowers,
    photoDataUrl,
    updatedAt: serverTimestamp(),
  });
  if (memberId === currentUser.uid && currentFirebaseAppUser) {
    if (resolvedFirebaseMember && resolvedFirebaseMember.uid === memberId) {
      resolvedFirebaseMember = { ...resolvedFirebaseMember, fullName: name, photoDataUrl };
    }
    emitFirebaseAuth({ ...currentFirebaseAppUser, fullName: name, photoDataUrl });
  }
}

export async function deleteWorkspaceMember(
  currentUser: AppUser,
  memberId: string,
): Promise<void> {
  assertAdminAccess();
  if (memberId === currentUser.workspaceOwnerId) {
    throw new Error('Primary workspace administrator cannot be removed.');
  }
  if (memberId === currentUser.uid) {
    throw new Error('You cannot remove your own signed-in account.');
  }

  if (IS_MARIADB_MODE) {
    await apiRequest<{ ok: boolean }>(`/api/workspace-users/${encodeURIComponent(memberId)}`, {
      method: 'DELETE',
    });
    return;
  }

  await deleteDoc(doc(db, 'workspaceMembers', memberId));
}
