import QRCode from 'qrcode';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const TOTP_STEP_SECONDS = 30;
const TOTP_DIGITS = 6;

export function encodeBase32(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let output = '';

  for (let i = 0; i < bytes.length; i += 1) {
    value = (value << 8) | bytes[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }

  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }

  return output;
}

export function decodeBase32(input: string): Uint8Array | null {
  const cleaned = input.toUpperCase().replace(/[\s=-]+/g, '');
  if (!cleaned || !/^[A-Z2-7]+$/.test(cleaned)) {
    return null;
  }

  let bits = 0;
  let value = 0;
  const out: number[] = [];

  for (let i = 0; i < cleaned.length; i += 1) {
    const idx = BASE32_ALPHABET.indexOf(cleaned[i]);
    if (idx === -1) return null;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }

  return new Uint8Array(out);
}

export function generateTotpSecret(byteLength = 20): string {
  const bytes = new Uint8Array(byteLength);
  window.crypto.getRandomValues(bytes);
  return encodeBase32(bytes);
}

export function buildOtpAuthUri(
  accountEmail: string,
  secret: string,
  issuer = 'Shiv Enterprise ERP',
): string {
  const cleanIssuer = issuer.trim() || 'Shiv Enterprise ERP';
  const cleanEmail = accountEmail.trim() || 'admin@shiventerprise.org';
  const label = `${encodeURIComponent(cleanIssuer)}:${encodeURIComponent(cleanEmail)}`;
  const params = new URLSearchParams({
    secret: secret.toUpperCase().replace(/[\s=-]+/g, ''),
    issuer: cleanIssuer,
    algorithm: 'SHA1',
    digits: String(TOTP_DIGITS),
    period: String(TOTP_STEP_SECONDS),
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}

function constantTimeStringEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function generateHotpForCounter(cryptoKey: CryptoKey, counter: number): Promise<string> {
  const counterBuf = new ArrayBuffer(8);
  const view = new DataView(counterBuf);
  const high = Math.floor(counter / 0x100000000);
  const low = counter >>> 0;
  view.setUint32(0, high, false);
  view.setUint32(4, low, false);

  const signature = await window.crypto.subtle.sign('HMAC', cryptoKey, counterBuf);
  const hmac = new Uint8Array(signature);
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binaryCode =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);

  const otp = binaryCode % 10 ** TOTP_DIGITS;
  return String(otp).padStart(TOTP_DIGITS, '0');
}

export async function verifyTotpCodeBrowser(
  secret: string,
  rawCode: string,
  windowSteps = 1,
  nowMs = Date.now(),
): Promise<boolean> {
  const normalizedCode = rawCode.replace(/[\s-]+/g, '');
  if (!/^\d{6}$/.test(normalizedCode)) {
    return false;
  }

  const secretBytes = decodeBase32(secret);
  if (!secretBytes || secretBytes.length < 10) {
    return false;
  }

  const keyCopy = new Uint8Array(secretBytes.length);
  keyCopy.set(secretBytes);

  const cryptoKey = await window.crypto.subtle.importKey(
    'raw',
    keyCopy.buffer,
    { name: 'HMAC', hash: 'SHA-1' },
    false,
    ['sign'],
  );

  const currentCounter = Math.floor(nowMs / 1000 / TOTP_STEP_SECONDS);
  let matched = false;

  for (let stepOffset = -windowSteps; stepOffset <= windowSteps; stepOffset += 1) {
    const counter = currentCounter + stepOffset;
    if (counter < 0) continue;
    const candidate = await generateHotpForCounter(cryptoKey, counter);
    if (constantTimeStringEqual(candidate, normalizedCode)) {
      matched = true;
    }
  }

  return matched;
}

async function fetchServerTimeMs(): Promise<number | null> {
  if (typeof window === 'undefined' || typeof fetch !== 'function') {
    return null;
  }
  try {
    const res = await fetch(window.location.origin + '/', {
      method: 'HEAD',
      cache: 'no-store',
    });
    const dateHeader = res.headers.get('date');
    if (!dateHeader) return null;
    const parsed = Date.parse(dateHeader);
    return Number.isFinite(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export async function verifyTotpCodeBrowserSynced(
  secret: string,
  rawCode: string,
  windowSteps = 1,
): Promise<boolean> {
  const localOk = await verifyTotpCodeBrowser(secret, rawCode, windowSteps, Date.now());
  if (localOk) return true;
  const serverNowMs = await fetchServerTimeMs();
  if (serverNowMs === null) return false;
  return verifyTotpCodeBrowser(secret, rawCode, windowSteps, serverNowMs);
}

export function formatSecretForDisplay(secret: string): string {
  const cleaned = secret.toUpperCase().replace(/[\s=-]+/g, '');
  return cleaned.match(/.{1,4}/g)?.join(' ') ?? cleaned;
}

export async function generateQrDataUrl(otpauthUrl: string): Promise<string> {
  return QRCode.toDataURL(otpauthUrl, {
    width: 224,
    margin: 2,
    errorCorrectionLevel: 'M',
    color: {
      dark: '#0f172a',
      light: '#ffffff',
    },
  });
}
