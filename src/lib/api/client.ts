export const API_URL = import.meta.env.VITE_API_URL ?? '';

if (import.meta.env.DEV && API_URL && !API_URL.includes(':5001')) {
  throw new Error(
    `[INV-PORT-002] Invalid local API base URL: "${API_URL}". Expected backend on port 5001 or empty (proxy). ` +
    `Set VITE_API_URL=http://localhost:5001 or leave it unset.`,
  );
}

const TOKEN_KEY = 'auth_token';

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string): void {
  localStorage.setItem(TOKEN_KEY, token);
}

export function clearToken(): void {
  localStorage.removeItem(TOKEN_KEY);
}

export async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string>),
  };
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const res = await fetch(`${API_URL}${path}`, {
    cache: 'no-store',
    ...options,
    headers,
  });

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    const err = new Error(body.error || `HTTP ${res.status}`);
    (err as any).reason = body.reason;
    throw err;
  }

  if (res.status === 204) return undefined as T;
  return res.json();
}
