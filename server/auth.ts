import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import {
  normalizeAllowedBorrowers,
  normalizeAllowedClients,
} from '../src/lib/clientAccess.ts';

export type AuthUserRole = 'Administrator' | 'Operator';

export interface AuthUserPayload {
  uid: string;
  email: string;
  emailVerified: boolean;
  workspaceOwnerId: string;
  role: AuthUserRole;
  fullName: string;
  allowedClients: string[];
  allowedBorrowers: string[];
}

export interface AuthedRequest extends Request {
  authUser?: AuthUserPayload;
}

export const SESSION_COOKIE_NAME = 'shiv_erp_session';

const EPHEMERAL_FALLBACK_SECRET = crypto.randomBytes(32);

function getSigningKey(): Buffer | string {
  const configured = process.env.SESSION_SECRET;
  if (configured && configured.trim().length >= 16) {
    return configured.trim();
  }
  return EPHEMERAL_FALLBACK_SECRET;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, hexHash] = parts;
  if (!salt || !hexHash) return false;
  try {
    const expected = Buffer.from(hexHash, 'hex');
    const actual = crypto.scryptSync(password, salt, expected.length);
    if (expected.length !== actual.length) return false;
    return crypto.timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

const TOKEN_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours max token lifetime; idle timeout enforced on client
const CHALLENGE_TTL_MS = 5 * 60 * 1000; // 5 minutes to complete Google Authenticator 2FA step

export function signAuthToken(user: AuthUserPayload): string {
  const role: AuthUserRole = user.role === 'Operator' ? 'Operator' : 'Administrator';
  const payload = {
    uid: user.uid,
    email: user.email,
    emailVerified: Boolean(user.emailVerified),
    workspaceOwnerId: user.workspaceOwnerId || user.uid,
    role,
    fullName: user.fullName || '',
    allowedClients: role === 'Operator' ? normalizeAllowedClients(user.allowedClients) : [],
    allowedBorrowers: role === 'Operator' ? normalizeAllowedBorrowers(user.allowedBorrowers) : [],
    purpose: 'session',
    exp: Date.now() + TOKEN_TTL_MS,
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSigningKey())
    .update(encodedPayload)
    .digest('base64url');
  return `${encodedPayload}.${sig}`;
}

function verifySignedPayload(token: string): {
  uid: string;
  email: string;
  emailVerified: boolean;
  workspaceOwnerId: string;
  role: AuthUserRole;
  fullName: string;
  allowedClients: string[];
  allowedBorrowers: string[];
  purpose: string;
} | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encodedPayload, sig] = parts;
  if (!encodedPayload || !sig) return null;

  try {
    const expectedSig = crypto
      .createHmac('sha256', getSigningKey())
      .update(encodedPayload)
      .digest('base64url');
    const sigBuf = Buffer.from(sig, 'utf8');
    const expectedBuf = Buffer.from(expectedSig, 'utf8');
    if (sigBuf.length !== expectedBuf.length) return null;
    if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return null;

    const raw = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8')) as {
      uid?: unknown;
      email?: unknown;
      emailVerified?: unknown;
      workspaceOwnerId?: unknown;
      role?: unknown;
      fullName?: unknown;
      allowedClients?: unknown;
      allowedBorrowers?: unknown;
      purpose?: unknown;
      exp?: unknown;
    };
    if (typeof raw.exp !== 'number' || Date.now() > raw.exp) return null;
    if (typeof raw.uid !== 'string' || !raw.uid) return null;
    if (typeof raw.email !== 'string' || !raw.email) return null;

    const role: AuthUserRole = raw.role === 'Operator' ? 'Operator' : 'Administrator';
    return {
      uid: raw.uid,
      email: raw.email,
      emailVerified: Boolean(raw.emailVerified),
      workspaceOwnerId:
        typeof raw.workspaceOwnerId === 'string' && raw.workspaceOwnerId
          ? raw.workspaceOwnerId
          : raw.uid,
      role,
      fullName: typeof raw.fullName === 'string' ? raw.fullName : '',
      allowedClients: role === 'Operator' ? normalizeAllowedClients(raw.allowedClients) : [],
      allowedBorrowers: role === 'Operator' ? normalizeAllowedBorrowers(raw.allowedBorrowers) : [],
      purpose: typeof raw.purpose === 'string' ? raw.purpose : 'session',
    };
  } catch {
    return null;
  }
}

export function verifyAuthToken(token: string): AuthUserPayload | null {
  const payload = verifySignedPayload(token);
  if (!payload || payload.purpose === '2fa_challenge') return null;
  return {
    uid: payload.uid,
    email: payload.email,
    emailVerified: payload.emailVerified,
    workspaceOwnerId: payload.workspaceOwnerId,
    role: payload.role,
    fullName: payload.fullName,
    allowedClients: payload.allowedClients,
    allowedBorrowers: payload.allowedBorrowers,
  };
}

export function sign2faChallengeToken(user: AuthUserPayload): string {
  const role: AuthUserRole = user.role === 'Operator' ? 'Operator' : 'Administrator';
  const payload = {
    uid: user.uid,
    email: user.email,
    emailVerified: Boolean(user.emailVerified),
    workspaceOwnerId: user.workspaceOwnerId || user.uid,
    role,
    fullName: user.fullName || '',
    allowedClients: role === 'Operator' ? normalizeAllowedClients(user.allowedClients) : [],
    allowedBorrowers: role === 'Operator' ? normalizeAllowedBorrowers(user.allowedBorrowers) : [],
    purpose: '2fa_challenge',
    exp: Date.now() + CHALLENGE_TTL_MS,
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSigningKey())
    .update(encodedPayload)
    .digest('base64url');
  return `${encodedPayload}.${sig}`;
}

export function verify2faChallengeToken(token: string): AuthUserPayload | null {
  const payload = verifySignedPayload(token);
  if (!payload || payload.purpose !== '2fa_challenge') return null;
  return {
    uid: payload.uid,
    email: payload.email,
    emailVerified: payload.emailVerified,
    workspaceOwnerId: payload.workspaceOwnerId,
    role: payload.role,
    fullName: payload.fullName,
    allowedClients: payload.allowedClients,
    allowedBorrowers: payload.allowedBorrowers,
  };
}

function parseCookieHeader(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const name = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (name) {
      try {
        out[name] = decodeURIComponent(val);
      } catch {
        out[name] = val;
      }
    }
  }
  return out;
}

function isHttpsRequest(req: Request): boolean {
  const proto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  const origin = String(req.headers.origin || '').toLowerCase();
  return Boolean(req.secure || proto.includes('https') || origin.startsWith('https://'));
}

export function setSessionCookie(req: Request, res: Response, token: string): void {
  const maxAgeSec = Math.floor(TOKEN_TTL_MS / 1000);
  const https = isHttpsRequest(req);
  const attrs = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    `Max-Age=${maxAgeSec}`,
    'HttpOnly',
    https ? 'Secure' : '',
    https ? 'SameSite=None' : 'SameSite=Lax',
    https ? 'Partitioned' : '',
  ]
    .filter(Boolean)
    .join('; ');
  res.setHeader('Set-Cookie', attrs);
}

export function clearSessionCookie(req: Request, res: Response): void {
  const https = isHttpsRequest(req);
  const attrs = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'Max-Age=0',
    'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
    'HttpOnly',
    https ? 'Secure' : '',
    https ? 'SameSite=None' : 'SameSite=Lax',
    https ? 'Partitioned' : '',
  ]
    .filter(Boolean)
    .join('; ');
  res.setHeader('Set-Cookie', attrs);
}

function isSameOriginForCookieMutation(req: Request): boolean {
  // Require explicit custom header set by the SPA fetch client
  if (req.headers['x-requested-with'] !== 'ShivERP') {
    return false;
  }
  const originHeader = req.headers.origin;
  if (!originHeader) {
    return true;
  }
  try {
    const originHost = new URL(originHeader).host.toLowerCase();
    const forwardedHost = String(req.headers['x-forwarded-host'] || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    const hostHeader = String(req.headers.host || '').toLowerCase();
    return Boolean(
      (forwardedHost && originHost === forwardedHost) || (hostHeader && originHost === hostHeader),
    );
  } catch {
    return false;
  }
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization || '';
  const match = /^Bearer\s+(.+)$/i.exec(header);

  let token = match ? match[1].trim() : '';
  let usedCookieAuth = false;

  if (!token) {
    const cookies = parseCookieHeader(req.headers.cookie);
    token = cookies[SESSION_COOKIE_NAME] || '';
    usedCookieAuth = Boolean(token);
  }

  if (!token) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }

  if (usedCookieAuth && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase())) {
    if (!isSameOriginForCookieMutation(req)) {
      res.status(403).json({ error: 'Cross-origin request blocked.' });
      return;
    }
  }

  const verified = verifyAuthToken(token);
  if (!verified) {
    res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
    return;
  }
  req.authUser = verified;
  next();
}
