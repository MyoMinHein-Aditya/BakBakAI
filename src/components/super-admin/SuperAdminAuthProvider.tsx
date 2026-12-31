"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";

export type SuperAdminAuthStatus = "checking" | "authenticated" | "denied";

interface SuperAdminAuthContextValue {
  status: SuperAdminAuthStatus;
  email: string | null;
  refreshSession: (force?: boolean) => Promise<boolean>;
  markSignedOut: () => void;
  handleAuthExpired: () => void;
}

const SuperAdminAuthContext = createContext<SuperAdminAuthContextValue | null>(null);

let inflightVerification: Promise<{ ok: boolean; email: string | null }> | null = null;
let cachedVerification: { ok: boolean; email: string | null; checkedAt: number } | null = null;
const SESSION_CACHE_TTL_MS = 60_000;

function hasFreshCache(): boolean {
  return Boolean(
    cachedVerification &&
      cachedVerification.ok &&
      Date.now() - cachedVerification.checkedAt < SESSION_CACHE_TTL_MS
  );
}

async function verifySuperAdminOnce(force = false): Promise<{ ok: boolean; email: string | null }> {
  if (!force && hasFreshCache() && cachedVerification) {
    return { ok: true, email: cachedVerification.email };
  }

  if (!force && inflightVerification) {
    return inflightVerification;
  }

  inflightVerification = (async () => {
    try {
      const res = await fetch("/api/v1/auth/me", { credentials: "same-origin" });
      if (!res.ok) {
        cachedVerification = null;
        return { ok: false, email: null };
      }
      const json = (await res.json()) as {
        ok: boolean;
        data?: { isSuperAdmin?: boolean; email?: string | null };
      };
      if (json.ok && json.data?.isSuperAdmin) {
        const result = { ok: true, email: json.data.email ?? null };
        cachedVerification = { ...result, checkedAt: Date.now() };
        return result;
      }
      cachedVerification = null;
      return { ok: false, email: null };
    } catch {
      cachedVerification = null;
      return { ok: false, email: null };
    } finally {
      inflightVerification = null;
    }
  })();

  return inflightVerification;
}

export function SuperAdminAuthProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const isLoginRoute = pathname === "/super-admin/login";

  const [status, setStatus] = useState<SuperAdminAuthStatus>(() => {
    if (hasFreshCache()) return "authenticated";
    return isLoginRoute ? "denied" : "checking";
  });
  const [email, setEmail] = useState<string | null>(() =>
    hasFreshCache() ? (cachedVerification?.email ?? null) : null
  );

  const refreshSession = useCallback(async (force = false) => {
    const result = await verifySuperAdminOnce(force);
    if (result.ok) {
      setEmail(result.email);
      setStatus("authenticated");
      return true;
    }
    setEmail(null);
    setStatus("denied");
    return false;
  }, []);

  const markSignedOut = useCallback(() => {
    cachedVerification = null;
    inflightVerification = null;
    setEmail(null);
    setStatus("denied");
  }, []);

  const handleAuthExpired = useCallback(() => {
    cachedVerification = null;
    inflightVerification = null;
    setEmail(null);
    setStatus("denied");
    if (!isLoginRoute) {
      router.replace("/super-admin/login");
    }
  }, [isLoginRoute, router]);

  useEffect(() => {
    if (isLoginRoute) return;
    if (status === "authenticated" && hasFreshCache()) return;

    let active = true;
    void verifySuperAdminOnce(false).then((result) => {
      if (!active) return;
      if (result.ok) {
        setEmail(result.email);
        setStatus("authenticated");
      } else {
        setEmail(null);
        setStatus("denied");
        router.replace("/super-admin/login");
      }
    });
    return () => {
      active = false;
    };
  }, [isLoginRoute, router, status]);

  useEffect(() => {
    if (isLoginRoute) return;
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        void refreshSession(true).then((ok) => {
          if (!ok) router.replace("/super-admin/login");
        });
      }
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, [isLoginRoute, refreshSession, router]);

  return (
    <SuperAdminAuthContext.Provider
      value={{ status, email, refreshSession, markSignedOut, handleAuthExpired }}
    >
      {children}
    </SuperAdminAuthContext.Provider>
  );
}

export function useSuperAdminAuth(): SuperAdminAuthContextValue {
  const ctx = useContext(SuperAdminAuthContext);
  if (!ctx) {
    throw new Error("useSuperAdminAuth must be used inside SuperAdminAuthProvider");
  }
  return ctx;
}
