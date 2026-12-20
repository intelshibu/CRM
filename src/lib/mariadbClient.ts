// In-memory session token and operations refresh bus for MariaDB VPS mode.
// Token is intentionally held only in JS memory (never written to localStorage/sessionStorage).

let inMemoryToken: string | null = null;
let unauthorizedHandler: (() => void) | null = null;
const refreshListeners = new Set<() => void>();

export function setMariaAuthToken(token: string | null): void {
  inMemoryToken = token;
}

export function getMariaAuthToken(): string | null {
  return inMemoryToken;
}

export function registerUnauthorizedHandler(handler: () => void): void {
  unauthorizedHandler = handler;
}

export function subscribeOperationsRefresh(cb: () => void): () => void {
  refreshListeners.add(cb);
  return () => {
    refreshListeners.delete(cb);
  };
}

export function notifyOperationsRefresh(): void {
  for (const cb of refreshListeners) {
    cb();
  }
}

export async function apiRequest<T = unknown>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const headers = new Headers(init.headers ?? undefined);
  if (!headers.has('Content-Type') && init.body && typeof init.body === 'string') {
    headers.set('Content-Type', 'application/json');
  }
  if (inMemoryToken) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }

  const res = await fetch(path, { ...init, headers });
  if (res.status === 401 && inMemoryToken) {
    unauthorizedHandler?.();
  }

  const contentType = res.headers.get('content-type') || '';
  if (!res.ok) {
    let errMessage = `Request failed (${res.status})`;
    if (contentType.includes('application/json')) {
      try {
        const body = (await res.json()) as { error?: unknown };
        if (typeof body.error === 'string' && body.error) {
          errMessage = body.error;
        }
      } catch {
        // Ignore parse error
      }
    }
    throw new Error(errMessage);
  }

  if (contentType.includes('application/json')) {
    return (await res.json()) as T;
  }
  return undefined as T;
}

export async function apiFetchBlob(path: string): Promise<Blob | null> {
  const headers = new Headers();
  if (inMemoryToken) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }
  const res = await fetch(path, { headers });
  if (res.status === 404) return null;
  if (res.status === 401 && inMemoryToken) {
    unauthorizedHandler?.();
  }
  if (!res.ok) {
    throw new Error(`Failed to download file (${res.status})`);
  }
  return res.blob();
}
