"use client";

import type { AuthResponse, LoginResponse } from "@operaya/contracts";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState
} from "react";
import { API_URL, parseApiError } from "@/lib/api";
import {
  createSessionRefresher,
  requestWithRefresh
} from "@/lib/auth-refresh";

type LoginInput = {
  tenantSlug: string;
  email: string;
  password: string;
};

type OnboardInput = {
  slug: string;
  name: string;
  legalName?: string;
  ownerName: string;
  ownerEmail: string;
  password: string;
};

type AuthContextValue = {
  session: AuthResponse | null;
  loading: boolean;
  login: (input: LoginInput) => Promise<{ challengeToken?: string }>;
  verifyMfa: (
    challengeToken: string,
    code: string,
    trustDevice: boolean
  ) => Promise<void>;
  onboard: (input: OnboardInput) => Promise<void>;
  logout: () => Promise<void>;
  refreshSession: () => Promise<void>;
  apiFetch: (path: string, init?: RequestInit) => Promise<Response>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<AuthResponse | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useMemo(
    () =>
      createSessionRefresher(async () => {
        const response = await fetch(`${API_URL}/auth/refresh`, {
          method: "POST",
          credentials: "include"
        });
        if (!response.ok) return null;
        return (await response.json()) as AuthResponse;
      }, setSession),
    []
  );

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      void refresh().finally(() => setLoading(false));
    }, 0);
    return () => window.clearTimeout(timeout);
  }, [refresh]);

  const authenticate = useCallback(
    async (path: "login" | "onboard", input: LoginInput | OnboardInput) => {
      const response = await fetch(`${API_URL}/auth/${path}`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input)
      });
      if (!response.ok) throw new Error(await parseApiError(response));
      const result = (await response.json()) as LoginResponse;
      if ("mfaRequired" in result) return { challengeToken: result.challengeToken };
      setSession(result);
      return {};
    },
    []
  );

  const apiFetch = useCallback(
    async (path: string, init: RequestInit = {}) => {
      const request = (token: string) =>
        fetch(`${API_URL}${path}`, {
          ...init,
          credentials: "include",
          headers: {
            ...(init.body && !(init.body instanceof FormData)
              ? { "Content-Type": "application/json" }
              : {}),
            ...init.headers,
            Authorization: `Bearer ${token}`
          }
        });

      return requestWithRefresh(session, refresh, request);
    },
    [refresh, session]
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      loading,
      login: (input) => authenticate("login", input),
      onboard: async (input) => {
        await authenticate("onboard", input);
      },
      verifyMfa: async (challengeToken, code, trustDevice) => {
        const response = await fetch(`${API_URL}/auth/mfa/verify`, {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ challengeToken, code, trustDevice })
        });
        if (!response.ok) throw new Error(await parseApiError(response));
        setSession((await response.json()) as AuthResponse);
      },
      logout: async () => {
        await fetch(`${API_URL}/auth/logout`, {
          method: "POST",
          credentials: "include"
        });
        setSession(null);
      },
      refreshSession: async () => {
        await refresh();
      },
      apiFetch
    }),
    [apiFetch, authenticate, loading, refresh, session]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used within AuthProvider");
  return context;
}
