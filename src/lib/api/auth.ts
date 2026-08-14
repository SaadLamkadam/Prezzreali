import { request, setToken, clearToken, getToken } from './client';

export interface AuthUser {
  id: string;
  email: string;
  role: 'admin' | 'user';
}

interface AuthResponse {
  token: string;
  user: AuthUser;
}

export const auth = {
  async login(email: string, password: string): Promise<AuthResponse> {
    const data = await request<AuthResponse>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    setToken(data.token);
    return data;
  },

  async register(email: string, password: string): Promise<AuthResponse> {
    const data = await request<AuthResponse>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    setToken(data.token);
    return data;
  },

  async me(): Promise<AuthUser | null> {
    if (!getToken()) return null;
    try {
      const data = await request<{ user: AuthUser }>('/api/auth/me');
      return data.user;
    } catch {
      clearToken();
      return null;
    }
  },

  signOut() {
    clearToken();
  },

  isAuthenticated(): boolean {
    return !!getToken();
  },
};
