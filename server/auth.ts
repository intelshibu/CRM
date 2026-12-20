import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

export interface AuthUserPayload {
  uid: string;
  email: string;
  emailVerified: boolean;
}

export interface AuthedRequest extends Request {
  authUser?: AuthUserPayload;
}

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

export function signAuthToken(user: AuthUserPayload): string {
  const payload = {
    uid: user.uid,
    email: user.email,
    emailVerified: Boolean(user.emailVerified),
    exp: Date.now() + TOKEN_TTL_MS,
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSigningKey())
    .update(encodedPayload)
    .digest('base64url');
  return `${encodedPayload}.${sig}`;
}

export function verifyAuthToken(token: string): AuthUserPayload | null {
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
      exp?: unknown;
    };
    if (typeof raw.exp !== 'number' || Date.now() > raw.exp) return null;
    if (typeof raw.uid !== 'string' || !raw.uid) return null;
    if (typeof raw.email !== 'string' || !raw.email) return null;

    return {
      uid: raw.uid,
      email: raw.email,
      emailVerified: Boolean(raw.emailVerified),
    };
  } catch {
    return null;
  }
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization || '';
  const match = /^Bearer\s+(.+)$/i.exec(header);
  if (!match) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  const verified = verifyAuthToken(match[1].trim());
  if (!verified) {
    res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
    return;
  }
  req.authUser = verified;
  next();
}
