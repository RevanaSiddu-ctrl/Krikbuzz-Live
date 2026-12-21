import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { LoginInput, PublicUser, SignupInput } from '@krikbuzz/shared';
import { ApiClientError, apiClient } from '../lib/api';

const TOKEN_STORAGE_KEY = 'krikbuzz_live_token';

interface AuthContextValue {
  user: PublicUser | null;
  token: string | null;
  isInitializing: boolean;
  login: (input: LoginInput) => Promise<PublicUser>;
  signup: (input: SignupInput) => Promise<PublicUser>;
  logout: () => void;
  refreshProfile: () => Promise<PublicUser | null>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [token, setToken] = useState<string | null>(() =>
    localStorage.getItem(TOKEN_STORAGE_KEY),
  );
  const [user, setUser] = useState<PublicUser | null>(null);
  const [isInitializing, setIsInitializing] = useState<boolean>(() =>
    Boolean(localStorage.getItem(TOKEN_STORAGE_KEY)),
  );

  const clearSession = useCallback(() => {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    setToken(null);
    setUser(null);
  }, []);

  const refreshProfile = useCallback(async (): Promise<PublicUser | null> => {
    const activeToken = localStorage.getItem(TOKEN_STORAGE_KEY);
    if (!activeToken) {
      clearSession();
      return null;
    }

    try {
      const res = await apiClient.getMe(activeToken);
      setToken(activeToken);
      setUser(res.user);
      return res.user;
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        clearSession();
      }
      return null;
    }
  }, [clearSession]);

  useEffect(() => {
    let active = true;
    const storedToken = localStorage.getItem(TOKEN_STORAGE_KEY);
    if (!storedToken) {
      setIsInitializing(false);
      return;
    }

    apiClient
      .getMe(storedToken)
      .then((res) => {
        if (!active) return;
        setToken(storedToken);
        setUser(res.user);
      })
      .catch(() => {
        if (!active) return;
        clearSession();
      })
      .finally(() => {
        if (active) setIsInitializing(false);
      });

    return () => {
      active = false;
    };
  }, [clearSession]);

  const login = useCallback(async (input: LoginInput): Promise<PublicUser> => {
    const res = await apiClient.login(input);
    localStorage.setItem(TOKEN_STORAGE_KEY, res.token);
    setToken(res.token);
    setUser(res.user);
    return res.user;
  }, []);

  const signup = useCallback(async (input: SignupInput): Promise<PublicUser> => {
    const res = await apiClient.signup(input);
    localStorage.setItem(TOKEN_STORAGE_KEY, res.token);
    setToken(res.token);
    setUser(res.user);
    return res.user;
  }, []);

  const logout = useCallback(() => {
    clearSession();
  }, [clearSession]);

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        isInitializing,
        login,
        signup,
        logout,
        refreshProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
