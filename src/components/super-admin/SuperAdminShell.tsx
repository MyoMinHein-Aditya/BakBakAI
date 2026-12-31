"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ToastContainer, toast } from "react-toastify";
import "react-toastify/dist/ReactToastify.css";
import { useSuperAdminAuth } from "@/components/super-admin/SuperAdminAuthProvider";

const NAV_ITEMS = [
  {
    href: "/super-admin/dashboard",
    label: "Overview",
    matches: ["/super-admin/dashboard"],
  },
  {
    href: "/super-admin/organizations",
    label: "Organizations",
    matches: ["/super-admin/organizations"],
  },
  {
    href: "/super-admin/billing",
    label: "Usage & Billing",
    matches: [
      "/super-admin/billing",
      "/super-admin/analytics",
      "/super-admin/provider-costs",
      "/super-admin/usage-monitoring",
    ],
  },
  {
    href: "/super-admin/monitoring",
    label: "Monitoring & Logs",
    matches: [
      "/super-admin/monitoring",
      "/super-admin/audit-logs",
      "/super-admin/campaign-control",
      "/super-admin/service-control",
      "/super-admin/notifications",
    ],
  },
  {
    href: "/super-admin/settings",
    label: "Settings",
    matches: [
      "/super-admin/settings",
      "/super-admin/test-environment",
      "/super-admin/test-portal",
    ],
  },
];

export interface ActiveWorkspaceContext {
  organizationId: string;
  organizationName: string;
}

export function SuperAdminShell({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { status: authState, email: adminEmail, markSignedOut } = useSuperAdminAuth();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [activeWorkspace, setActiveWorkspace] = useState<ActiveWorkspaceContext | null>(null);

  useEffect(() => {
    try {
      const raw = window.sessionStorage.getItem("bakbak_sa_workspace");
      if (raw) {
        setActiveWorkspace(JSON.parse(raw) as ActiveWorkspaceContext);
      }
    } catch {
      /* ignore storage errors */
    }
  }, [pathname]);

  async function handleSignOut() {
    await fetch("/api/v1/super-admin/auth/logout", {
      method: "POST",
      credentials: "same-origin",
    }).catch(() => undefined);
    try {
      window.sessionStorage.removeItem("bakbak_sa_workspace");
    } catch {
      /* ignore */
    }
    markSignedOut();
    toast.info("Signed out of Super Admin.");
    router.replace("/super-admin/login");
  }

  function exitWorkspace() {
    try {
      window.sessionStorage.removeItem("bakbak_sa_workspace");
    } catch {
      /* ignore */
    }
    setActiveWorkspace(null);
    toast.info("Exited organization workspace context.");
    router.push("/super-admin/organizations");
  }

  if (authState === "checking") {
    return (
      <div style={{ minHeight: "100vh", display: "grid", placeItems: "center", background: "#FFFFFF", color: "#111113", fontFamily: "Inter, sans-serif" }}>
        <p>Verifying Super Admin session...</p>
      </div>
    );
  }

  if (authState === "denied") {
    return (
      <div style={{ minHeight: "100vh", display: "grid", placeItems: "center", background: "#FFFFFF", color: "#111113", padding: 24, fontFamily: "Inter, sans-serif" }}>
        <div style={{ maxWidth: 440, background: "#FFFFFF", border: "1px solid #E6E6E6", borderRadius: 12, padding: 28 }}>
          <h1 style={{ margin: "0 0 8px", fontFamily: "'Crimson Pro', Georgia, serif", fontSize: 28, fontWeight: 600, color: "#721C2A" }}>
            Super Admin Access Required
          </h1>
          <p style={{ margin: "0 0 18px", color: "#4A4A4A", fontSize: 14, lineHeight: 1.5 }}>
            Redirecting to Super Admin login...
          </p>
          <Link href="/super-admin/login" style={{ display: "inline-flex", alignItems: "center", height: 40, padding: "0 16px", borderRadius: 8, background: "#721C2A", color: "#FFFFFF", textDecoration: "none", fontSize: 14, fontWeight: 600 }}>
            Super Admin Login
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div style={{ minHeight: "100vh", display: "flex", background: "#FFFFFF", color: "#111113", fontFamily: "Inter, system-ui, sans-serif" }}>
      <ToastContainer position="top-right" autoClose={3500} theme="light" />
      <aside
        style={{
          width: 256,
          flexShrink: 0,
          background: "#FFFFFF",
          color: "#111113",
          borderRight: "1px solid #E6E6E6",
          padding: "28px 20px",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
        }}
        className={mobileOpen ? "sa-side is-open" : "sa-side"}
      >
        <div>
          <div style={{ padding: "0 8px 18px", borderBottom: "1px solid #E6E6E6" }}>
            <div style={{ fontFamily: "'Crimson Pro', Georgia, serif", fontSize: 28, fontWeight: 700, color: "#111113", letterSpacing: "-0.01em" }}>
              {/* The B mark is the first letter of "BakBak". */}
              <svg role="img" aria-label="B" viewBox="8 7 30 36" style={{ display: "inline-block", width: ".6em", height: ".72em", verticalAlign: "baseline", overflow: "visible" }}>
                <path d="M12 38C12 38 14 14 24 10C31 7 35 13 31 19C27 25 18 24 18 24C18 24 30 23 34 30C38 37 30 42 22 39" stroke="#111113" strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round" fill="none" />
                <circle cx="12" cy="38" r="3.2" fill="#721C2A" />
              </svg>
              akBak<span style={{ color: "#721C2A", fontFamily: "Inter, sans-serif", fontSize: 17 }}>.ai</span>
            </div>
            <div style={{ marginTop: 4, fontSize: 11, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: "#721C2A" }}>
              Super Admin Control
            </div>
          </div>

          <nav aria-label="Super Admin Navigation" style={{ display: "flex", flexDirection: "column", gap: 4, marginTop: 18 }}>
            {NAV_ITEMS.map((item) => {
              const active = item.matches.some(
                (m) => pathname === m || pathname.startsWith(m + "/")
              );
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setMobileOpen(false)}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    height: 40,
                    padding: "0 12px",
                    borderRadius: 8,
                    fontSize: 14,
                    fontWeight: active ? 600 : 500,
                    textDecoration: "none",
                    color: active ? "#111113" : "#6B6B6B",
                    background: active ? "#F2F2F2" : "transparent",
                    boxShadow: active ? "inset 3px 0 0 #721C2A" : "none",
                  }}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>
        </div>

        <div style={{ borderTop: "1px solid #E6E6E6", paddingTop: 14, fontSize: 12.5, color: "#6B6B6B" }}>
          <div style={{ fontWeight: 600, color: "#111113", marginBottom: 4, overflow: "hidden", textOverflow: "ellipsis" }}>
            {adminEmail ?? "SUPER_ADMIN"}
          </div>
          <button
            type="button"
            onClick={handleSignOut}
            style={{
              marginTop: 6,
              width: "100%",
              height: 36,
              borderRadius: 8,
              border: "1px solid #D6D6D6",
              background: "#FFFFFF",
              color: "#111113",
              fontSize: 13,
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            Sign Out
          </button>
        </div>
      </aside>

      <main style={{ flex: 1, minWidth: 0, padding: "36px 48px", background: "#FAF9F6" }}>
        {activeWorkspace ? (
          <div
            style={{
              marginBottom: 18,
              padding: "12px 16px",
              borderRadius: 10,
              background: "#FFFFFF",
              border: "1px solid #721C2A",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              gap: 12,
              flexWrap: "wrap",
            }}
          >
            <div style={{ fontSize: 13, color: "#111113" }}>
              <strong style={{ color: "#721C2A" }}>Read-Only Organization Workspace:</strong> {activeWorkspace.organizationName} ({activeWorkspace.organizationId}) — Private transcripts &amp; recordings restricted.
            </div>
            <button
              type="button"
              onClick={exitWorkspace}
              style={{
                height: 34,
                padding: "0 12px",
                borderRadius: 8,
                border: "1px solid #D6D6D6",
                background: "#FFFFFF",
                color: "#111113",
                fontSize: 12.5,
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              Exit Workspace → Super Admin
            </button>
          </div>
        ) : null}

        <header style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 16, marginBottom: 24, flexWrap: "wrap" }}>
          <div>
            <h1 style={{ margin: 0, fontFamily: "'Crimson Pro', Georgia, serif", fontSize: 36, lineHeight: "42px", fontWeight: 600, color: "#111113", letterSpacing: "-0.01em" }}>
              {title}
            </h1>
            {subtitle ? <p style={{ margin: "6px 0 0", color: "#6B6B6B", fontSize: 14.5 }}>{subtitle}</p> : null}
          </div>
          <button
            type="button"
            className="sa-mobile-toggle"
            onClick={() => setMobileOpen((v) => !v)}
            style={{ display: "none", padding: "8px 12px", borderRadius: 8, border: "1px solid #D6D6D6", background: "#fff", fontSize: 13, cursor: "pointer" }}
          >
            Menu
          </button>
        </header>
        {children}
      </main>

      <style>{`
        @media (max-width: 860px) {
          .sa-mobile-toggle { display: inline-flex !important; }
          .sa-side { position: fixed; inset: 0 auto 0 0; z-index: 50; transform: translateX(-100%); transition: transform 0.2s ease; }
          .sa-side.is-open { transform: translateX(0); }
        }
      `}</style>
    </div>
  );
}
