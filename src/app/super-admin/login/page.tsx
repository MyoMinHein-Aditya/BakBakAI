"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { ToastContainer, toast } from "react-toastify";
import "react-toastify/dist/ReactToastify.css";
import { useSuperAdminAuth } from "@/components/super-admin/SuperAdminAuthProvider";

export default function SuperAdminLoginPage() {
  const router = useRouter();
  const { refreshSession } = useSuperAdminAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    if (!email.trim() || !password) {
      const msg = "Please enter both Super Admin email and password.";
      setErrorMsg(msg);
      toast.warning(msg);
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch("/api/v1/super-admin/auth/login", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier: email.trim(), password }),
      });
      const json = (await res.json()) as {
        ok: boolean;
        error?: { message?: string };
      };
      if (!res.ok || !json.ok) {
        const msg = json.error?.message || "Invalid Super Admin credentials.";
        setErrorMsg(msg);
        toast.error(msg);
        return;
      }
      await refreshSession(true);
      toast.success("Signed in to Super Admin Control Panel.");
      router.replace("/super-admin/dashboard");
    } catch {
      const msg = "Unable to reach authentication server.";
      setErrorMsg(msg);
      toast.error(msg);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      style={{
        minHeight: "100vh",
        display: "grid",
        placeItems: "center",
        background: "#FAF9F6",
        padding: 24,
        fontFamily: "Inter, system-ui, sans-serif",
      }}
    >
      <ToastContainer position="top-right" autoClose={3500} theme="light" />
      <div
        style={{
          width: "100%",
          maxWidth: 420,
          background: "#FFFFFF",
          borderRadius: 12,
          padding: 32,
          border: "1px solid #E6E6E6",
        }}
      >
        <div style={{ marginBottom: 24 }}>
          <div style={{ fontSize: 11.5, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: "#721C2A" }}>
            BakBak.ai Platform Administration
          </div>
          <h1 style={{ margin: "6px 0 6px", fontFamily: "'Crimson Pro', Georgia, serif", fontSize: 32, fontWeight: 600, color: "#111113" }}>
            Super Admin Sign In
          </h1>
          <p style={{ margin: 0, fontSize: 14, color: "#6B6B6B", lineHeight: 1.5 }}>
            Restricted platform control center. Authorized Super Administrators only.
          </p>
        </div>

        {errorMsg ? (
          <div
            role="alert"
            style={{
              marginBottom: 16,
              padding: "10px 12px",
              borderRadius: 8,
              background: "#FEF2F2",
              border: "1px solid #FECACA",
              color: "#991B1B",
              fontSize: 13,
            }}
          >
            {errorMsg}
          </div>
        ) : null}

        <form onSubmit={handleSubmit} noValidate style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <div>
            <label htmlFor="sa-email" style={{ display: "block", fontSize: 13, fontWeight: 600, color: "#334155", marginBottom: 6 }}>
              Admin Email
            </label>
            <input
              id="sa-email"
              type="email"
              autoComplete="username"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Enter admin email"
              style={{
                width: "100%",
                boxSizing: "border-box",
                padding: "10px 12px",
                borderRadius: 8,
                border: "1px solid #CBD5E1",
                fontSize: 14,
                outline: "none",
              }}
            />
          </div>

          <div>
            <label htmlFor="sa-password" style={{ display: "block", fontSize: 13, fontWeight: 600, color: "#334155", marginBottom: 6 }}>
              Password
            </label>
            <input
              id="sa-password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••••••"
              style={{
                width: "100%",
                boxSizing: "border-box",
                padding: "10px 12px",
                borderRadius: 8,
                border: "1px solid #CBD5E1",
                fontSize: 14,
                outline: "none",
              }}
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            style={{
              marginTop: 4,
              padding: "11px 16px",
              borderRadius: 8,
              border: "none",
              background: submitting ? "#94A3B8" : "#721C2A",
              color: "#FFFFFF",
              fontSize: 14,
              fontWeight: 600,
              cursor: submitting ? "not-allowed" : "pointer",
            }}
          >
            {submitting ? "Verifying credentials..." : "Sign In to Super Admin"}
          </button>
        </form>
      </div>
    </div>
  );
}
