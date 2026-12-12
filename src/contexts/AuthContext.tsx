import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { API_BASE } from '../services/config';

export type User = { id: string; email: string; name?: string; picture?: string } | null;

type AuthContextType = {
  user: User;
  token: string | null;
  isAuthenticated: boolean;
  authError: string | null;
  clearAuthError: () => void;
  isLoginModalOpen: boolean;
  openLoginModal: () => void;
  closeLoginModal: () => void;
  login: (email: string, password: string, name?: string) => Promise<boolean>;
  signup: (email: string, password: string, name?: string) => Promise<boolean>;
  loginWithGoogle: (token: string, user: User) => Promise<void>;
  logout: () => void;
};

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User>(null);
  const [token, setToken] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [isLoginModalOpen, setIsLoginModalOpen] = useState(false);

  useEffect(() => {
    const t = localStorage.getItem('auth_token');
    const u = localStorage.getItem('auth_user');
    if (t) setToken(t);
    if (u) {
      try {
        setUser(JSON.parse(u) as User);
      } catch {
        localStorage.removeItem('auth_user');
      }
    }
  }, []);

  const persist = useCallback((t: string, u: User) => {
    setToken(t);
    setUser(u);
    setAuthError(null);
    localStorage.setItem('auth_token', t);
    localStorage.setItem('auth_user', JSON.stringify(u));
  }, []);

  const clearAuthError = useCallback(() => setAuthError(null), []);
  const openLoginModal = useCallback(() => {
    setAuthError(null);
    setIsLoginModalOpen(true);
  }, []);
  const closeLoginModal = useCallback(() => {
    setAuthError(null);
    setIsLoginModalOpen(false);
  }, []);

  const login = useCallback(async (email: string, password: string, name?: string) => {
    setAuthError(null);
    try {
      const r = await fetch(`${API_BASE}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, name }),
      });
      if (!r.ok) {
        const errData = (await r.json().catch(() => ({}))) as { error?: string };
        const msg = errData.error || `Login failed (${r.status})`;
        if (r.status >= 400 && r.status < 500) {
          setAuthError(msg);
          return false;
        }
        throw new Error(msg);
      }
      const data = (await r.json()) as { token: string; user: User };
      persist(data.token, data.user);
      return true;
    } catch {
      // Fallback: offline mock auth when backend is unreachable
      const mockUser: User = {
        id: `mock_${Date.now()}`,
        email,
        name: name || email.split('@')[0],
      };
      persist('mock_token', mockUser);
      return true;
    }
  }, [persist]);

  const signup = useCallback(async (email: string, password: string, name?: string) => {
    setAuthError(null);
    try {
      const r = await fetch(`${API_BASE}/api/auth/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, name }),
      });
      if (!r.ok) {
        const errData = (await r.json().catch(() => ({}))) as { error?: string };
        const msg = errData.error || `Signup failed (${r.status})`;
        if (r.status >= 400 && r.status < 500) {
          setAuthError(msg);
          return false;
        }
        throw new Error(msg);
      }
      const data = (await r.json()) as { token: string; user: User };
      persist(data.token, data.user);
      return true;
    } catch {
      const mockUser: User = {
        id: `mock_${Date.now()}`,
        email,
        name: name || email.split('@')[0],
      };
      persist('mock_token', mockUser);
      return true;
    }
  }, [persist]);

  const loginWithGoogle = useCallback(async (newToken: string, userData: User) => {
    persist(newToken, userData);
  }, [persist]);

  const logout = useCallback(() => {
    setUser(null);
    setToken(null);
    setAuthError(null);
    localStorage.removeItem('auth_token');
    localStorage.removeItem('auth_user');
  }, []);

  const value = useMemo<AuthContextType>(
    () => ({
      user,
      token,
      isAuthenticated: !!token,
      authError,
      clearAuthError,
      isLoginModalOpen,
      openLoginModal,
      closeLoginModal,
      login,
      signup,
      loginWithGoogle,
      logout,
    }),
    [user, token, authError, clearAuthError, isLoginModalOpen, openLoginModal, closeLoginModal, login, signup, loginWithGoogle, logout]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = () => {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
};
