import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { LoginInput, PublicUser, SignupInput } from '@krikbuzz/shared';
import { ApiClientError, apiClient, setUnauthorizedHandler } from '../lib/api';

const TOKEN_STORAGE_KEY = 'krikbuzz_live_token';
const PENDING_EMAIL_STORAGE_KEY = 'krikbuzz_pending_verification_email';

interface AuthContextValue {
  user: PublicUser | null;
  token: string | null;
  hasPassword: boolean | null;
  isInitializing: boolean;
  googleClientId: string | null;
  emailConfigured: boolean;
  pendingVerificationEmail: string | null;
  sessionNotice: string | null;
  clearSessionNotice: () => void;
  setPendingVerificationEmail: (email: string | null) => void;
  markPasswordConfigured: () => void;
  login: (input: LoginInput) => Promise<PublicUser>;
  loginWithGoogle: (idToken: string) => Promise<PublicUser>;
  signup: (input: SignupInput) => Promise<PublicUser>;
  completeEmailVerification: (verificationToken: string) => Promise<{
    message: string;
    user: PublicUser;
  }>;
  logout: () => void;
  refreshProfile: () => Promise<PublicUser | null>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const ENV_GOOGLE_CLIENT_ID =
  (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined)?.trim() || null;

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [token, setToken] = useState<string | null>(() =>
    localStorage.getItem(TOKEN_STORAGE_KEY),
  );
  const [user, setUser] = useState<PublicUser | null>(null);
  const [hasPassword, setHasPassword] = useState<boolean | null>(null);
  const [isInitializing, setIsInitializing] = useState<boolean>(() =>
    Boolean(localStorage.getItem(TOKEN_STORAGE_KEY)),
  );
  const [googleClientId, setGoogleClientId] = useState<string | null>(
    ENV_GOOGLE_CLIENT_ID,
  );
  const [emailConfigured, setEmailConfigured] = useState<boolean>(false);
  const [pendingVerificationEmail, setPendingEmailState] = useState<string | null>(
    () => sessionStorage.getItem(PENDING_EMAIL_STORAGE_KEY),
  );
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);

  const setPendingVerificationEmail = useCallback((email: string | null) => {
    if (email) {
      sessionStorage.setItem(PENDING_EMAIL_STORAGE_KEY, email);
    } else {
      sessionStorage.removeItem(PENDING_EMAIL_STORAGE_KEY);
    }
    setPendingEmailState(email);
  }, []);

  const clearSession = useCallback((notice?: string) => {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    setToken(null);
    setUser(null);
    setHasPassword(null);
    if (notice) {
      setSessionNotice(notice);
    }
  }, []);

  const markPasswordConfigured = useCallback(() => {
    setHasPassword(true);
  }, []);

  const clearSessionNotice = useCallback(() => {
    setSessionNotice(null);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      clearSession('Your session expired or is invalid. Please sign in again.');
    });
    return () => {
      setUnauthorizedHandler(null);
    };
  }, [clearSession]);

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
      if (typeof res.hasPassword === 'boolean') {
        setHasPassword(res.hasPassword);
      }
      return res.user;
    } catch (err) {
      if (
        err instanceof ApiClientError &&
        (err.status === 401 || err.status === 403)
      ) {
        clearSession('Your session expired or is invalid. Please sign in again.');
      }
      return null;
    }
  }, [clearSession]);

  useEffect(() => {
    let active = true;

    apiClient
      .getAuthConfig()
      .then((cfg) => {
        if (!active) return;
        if (!ENV_GOOGLE_CLIENT_ID && cfg.googleClientId) {
          setGoogleClientId(cfg.googleClientId);
        }
        setEmailConfigured(cfg.emailConfigured);
      })
      .catch(() => {
        // Non-fatal if API is offline during initial render
      });

    const storedToken = localStorage.getItem(TOKEN_STORAGE_KEY);
    if (!storedToken) {
      setIsInitializing(false);
      return () => {
        active = false;
      };
    }

    apiClient
      .getMe(storedToken)
      .then((res) => {
        if (!active) return;
        setToken(storedToken);
        setUser(res.user);
        if (typeof res.hasPassword === 'boolean') {
          setHasPassword(res.hasPassword);
        }
      })
      .catch(() => {
        if (!active) return;
        clearSession('Your previous session expired. Please sign in again.');
      })
      .finally(() => {
        if (active) setIsInitializing(false);
      });

    return () => {
      active = false;
    };
  }, [clearSession]);

  const login = useCallback(
    async (input: LoginInput): Promise<PublicUser> => {
      const res = await apiClient.login(input);
      localStorage.setItem(TOKEN_STORAGE_KEY, res.token);
      setToken(res.token);
      setUser(res.user);
      setHasPassword(true);
      setSessionNotice(null);
      setPendingVerificationEmail(null);
      return res.user;
    },
    [setPendingVerificationEmail],
  );

  const loginWithGoogle = useCallback(
    async (idToken: string): Promise<PublicUser> => {
      const res = await apiClient.googleAuth(idToken);
      localStorage.setItem(TOKEN_STORAGE_KEY, res.token);
      setToken(res.token);
      setUser(res.user);
      setHasPassword(null);
      setSessionNotice(null);
      setPendingVerificationEmail(null);
      void apiClient
        .getMe(res.token)
        .then((me) => {
          if (typeof me.hasPassword === 'boolean') {
            setHasPassword(me.hasPassword);
          }
        })
        .catch(() => undefined);
      return res.user;
    },
    [setPendingVerificationEmail],
  );

  /**
   * Signup issues a restricted pre-verification token on the backend; the user
   * does NOT receive full authenticated access in the UI until verified.
   */
  const signup = useCallback(
    async (input: SignupInput): Promise<PublicUser> => {
      const res = await apiClient.signup(input);
      clearSession();
      setPendingVerificationEmail(res.user.email);
      return res.user;
    },
    [clearSession, setPendingVerificationEmail],
  );

  const completeEmailVerification = useCallback(
    async (
      verificationToken: string,
    ): Promise<{ message: string; user: PublicUser }> => {
      const res = await apiClient.verifyEmail(verificationToken);
      localStorage.setItem(TOKEN_STORAGE_KEY, res.token);
      setToken(res.token);
      setUser(res.user);
      setHasPassword(true);
      setSessionNotice(null);
      setPendingVerificationEmail(null);
      return { message: res.message, user: res.user };
    },
    [setPendingVerificationEmail],
  );

  const logout = useCallback(() => {
    clearSession();
    setSessionNotice(null);
  }, [clearSession]);

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        hasPassword,
        isInitializing,
        googleClientId,
        emailConfigured,
        pendingVerificationEmail,
        sessionNotice,
        clearSessionNotice,
        setPendingVerificationEmail,
        markPasswordConfigured,
        login,
        loginWithGoogle,
        signup,
        completeEmailVerification,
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
