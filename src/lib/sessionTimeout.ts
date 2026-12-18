export const IDLE_TIMEOUT_MS = 10 * 60 * 1000; // 10 minutes

const LAST_ACTIVITY_KEY = 'shiv_erp_last_activity_at';
const AUTO_LOGOUT_NOTICE_KEY = 'shiv_erp_auto_logout_notice';

export function recordSessionActivity(timestamp = Date.now()): void {
  try {
    localStorage.setItem(LAST_ACTIVITY_KEY, String(timestamp));
  } catch {
    // Ignore storage failures in restricted browser modes
  }
}

export function getLastSessionActivity(): number | null {
  try {
    const raw = localStorage.getItem(LAST_ACTIVITY_KEY);
    if (!raw) return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  } catch {
    return null;
  }
}

export function clearSessionActivity(): void {
  try {
    localStorage.removeItem(LAST_ACTIVITY_KEY);
  } catch {
    // Ignore storage failures
  }
}

export function setAutoLogoutNotice(message: string): void {
  try {
    localStorage.setItem(AUTO_LOGOUT_NOTICE_KEY, message);
  } catch {
    // Ignore storage failures
  }
}

export function consumeAutoLogoutNotice(): string | null {
  try {
    const msg = localStorage.getItem(AUTO_LOGOUT_NOTICE_KEY);
    if (msg) {
      localStorage.removeItem(AUTO_LOGOUT_NOTICE_KEY);
    }
    return msg;
  } catch {
    return null;
  }
}
