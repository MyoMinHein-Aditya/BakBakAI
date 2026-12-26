"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { SuperAdminShell } from "@/components/super-admin/SuperAdminShell";
import {
  CustomSelect,
  SectionErrorBanner,
  SectionLoadingBanner,
  type SectionErrorState,
  notify,
} from "@/components/super-admin/AdminControls";
import { useSuperAdminAuth } from "@/components/super-admin/SuperAdminAuthProvider";
import {
  classifySuperAdminError,
  createLatestRequestGuard,
  fetchSuperAdminJson,
  isAbortError,
  normalizeSettingsData,
  type SettingsData,
} from "@/lib/super-admin-api";

export default function SuperAdminSettingsPage() {
  const { status: authStatus, handleAuthExpired } = useSuperAdminAuth();
  const [data, setData] = useState<SettingsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<SectionErrorState | null>(null);
  const [defaultLimit, setDefaultLimit] = useState("2");
  const [allowTestCalls, setAllowTestCalls] = useState("true");
  const [maintenanceNotice, setMaintenanceNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const requestGuardRef = useRef(createLatestRequestGuard());

  const load = useCallback(async () => {
    const { signal, isLatest } = requestGuardRef.current.next();
    setLoading(true);
    setError(null);
    try {
      const next = await fetchSuperAdminJson(
        "/api/v1/super-admin/settings",
        normalizeSettingsData,
        { signal, onAuthExpired: handleAuthExpired }
      );
      if (!isLatest()) return;
      setData(next);
      setDefaultLimit(String(next.savedConfig.defaultTestRecipientLimit));
      setAllowTestCalls(String(next.savedConfig.allowTestCalls));
      setMaintenanceNotice(next.savedConfig.maintenanceNotice);
    } catch (err) {
      if (isAbortError(err) || !isLatest()) return;
      const classified = classifySuperAdminError(err);
      setError({ kind: classified.kind, message: classified.message });
      notify.error(classified.message);
    } finally {
      if (isLatest()) {
        setLoading(false);
      }
    }
  }, [handleAuthExpired]);

  useEffect(() => {
    if (authStatus !== "authenticated") return;
    void load();
    const guard = requestGuardRef.current;
    return () => guard.abort();
  }, [authStatus, load]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch("/api/v1/super-admin/settings", {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          defaultTestRecipientLimit: Number(defaultLimit),
          allowTestCalls: allowTestCalls === "true",
          maintenanceNotice: maintenanceNotice.trim(),
        }),
      });
      if (res.status === 401) {
        handleAuthExpired();
        return;
      }
      const json = (await res.json()) as { ok: boolean; error?: { message: string } };
      if (!res.ok || !json.ok) throw new Error(json.error?.message || "Failed to save settings");
      notify.success("Platform settings saved to database.");
      await load();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Failed to save settings");
    } finally {
      setSaving(false);
    }
  }

  const voiceRegistry = Array.isArray(data?.voiceRegistry) ? data.voiceRegistry : [];

  return (
    <SuperAdminShell
      title="Platform Settings & Voice Registry"
      subtitle="Persistent Super Admin configuration, frozen voice engine baseline, and verified 8-voice Sarvam registry."
    >
      {error ? <SectionErrorBanner error={error} onRetry={() => void load()} /> : null}
      {loading && !data ? <SectionLoadingBanner label="Loading platform settings..." /> : null}

      <section style={{ background: "#fff", border: "1px solid #E2E8F0", borderRadius: 12, padding: 20, marginBottom: 20 }}>
        <h2 style={{ margin: "0 0 12px", fontSize: 16, fontWeight: 700 }}>Configurable Platform Settings</h2>
        <form onSubmit={handleSave} style={{ display: "flex", flexDirection: "column", gap: 14, maxWidth: 560 }}>
          <div style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
            <CustomSelect
              id="settings-test-limit"
              label="Default Test Recipient Limit (Max 5)"
              value={defaultLimit}
              options={[1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: `${n} recipients` }))}
              onChange={setDefaultLimit}
            />
            <CustomSelect
              id="settings-allow-test"
              label="Test Environment Calling"
              value={allowTestCalls}
              options={[
                { value: "true", label: "Enabled (Controlled)" },
                { value: "false", label: "Disabled" },
              ]}
              onChange={setAllowTestCalls}
            />
          </div>
          <div>
            <label htmlFor="settings-notice" style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#475569", marginBottom: 4 }}>
              Platform Maintenance Notice (Optional)
            </label>
            <input
              id="settings-notice"
              value={maintenanceNotice}
              onChange={(e) => setMaintenanceNotice(e.target.value)}
              placeholder="No active maintenance notice"
              style={{ width: "100%", boxSizing: "border-box", padding: "9px 12px", borderRadius: 8, border: "1px solid #CBD5E1", fontSize: 13.5 }}
            />
          </div>
          <div>
            <button
              type="submit"
              disabled={saving}
              style={{ padding: "9px 18px", borderRadius: 8, border: "none", background: "#721C2A", color: "#fff", fontWeight: 600, fontSize: 13.5, cursor: "pointer" }}
            >
              {saving ? "Saving..." : "Save Settings"}
            </button>
          </div>
        </form>
      </section>

      <section style={{ background: "#fff", border: "1px solid #E2E8F0", borderRadius: 12, padding: 20, marginBottom: 20 }}>
        <h2 style={{ margin: "0 0 12px", fontSize: 16, fontWeight: 700 }}>Frozen Voice Engine Baseline</h2>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 12, fontSize: 13.5 }}>
          <div><strong>LLM:</strong> {data?.frozenVoiceEngine.llmProvider ?? "sarvam"} / {data?.frozenVoiceEngine.llmModel ?? "sarvam-105b"}</div>
          <div><strong>STT:</strong> {data?.frozenVoiceEngine.sttProvider ?? "sarvam"} / {data?.frozenVoiceEngine.sttModel ?? "saaras:v4"}</div>
          <div><strong>TTS:</strong> {data?.frozenVoiceEngine.ttsProvider ?? "sarvam"} / {data?.frozenVoiceEngine.ttsModel ?? "bulbul:v4-flash"}</div>
          <div><strong>Telephony:</strong> {data?.frozenVoiceEngine.voiceProvider ?? "exotel"}</div>
        </div>
      </section>

      <section style={{ background: "#fff", border: "1px solid #E2E8F0", borderRadius: 12, padding: 20, marginBottom: 20 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
          <div>
            <h2 style={{ margin: "0 0 6px", fontSize: 16, fontWeight: 700 }}>
              Organization-Scoped Provider Architecture (Prepared)
            </h2>
            <p style={{ margin: 0, fontSize: 13, color: "#475569" }}>
              <strong>Production Organizations:</strong> Sarvam AI + Exotel Telephony (₹300 minimum top-up enforced).{" "}
              <strong>Demo Organizations:</strong> Bolna demo provider isolation (no paid Sarvam/Exotel dispatch).
            </p>
          </div>
          <Link
            href="/super-admin/test-environment"
            style={{
              padding: "9px 14px",
              borderRadius: 8,
              background: "#721C2A",
              color: "#FFFFFF",
              textDecoration: "none",
              fontSize: 13,
              fontWeight: 600,
            }}
          >
            Open Free Test Environment →
          </Link>
        </div>
      </section>

      <section style={{ background: "#fff", border: "1px solid #E2E8F0", borderRadius: 12, padding: 20 }}>
        <h2 style={{ margin: "0 0 12px", fontSize: 16, fontWeight: 700 }}>
          Verified Voice Library (4 Male + 4 Female)
        </h2>
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13.5 }}>
            <thead>
              <tr style={{ textAlign: "left", borderBottom: "1px solid #E2E8F0", color: "#64748B", fontSize: 12 }}>
                <th style={{ padding: "8px" }}>Display Name</th>
                <th style={{ padding: "8px" }}>Voice ID</th>
                <th style={{ padding: "8px" }}>Gender</th>
                <th style={{ padding: "8px" }}>Provider / Model</th>
                <th style={{ padding: "8px" }}>Languages</th>
                <th style={{ padding: "8px" }}>Status</th>
              </tr>
            </thead>
            <tbody>
              {voiceRegistry.map((v) => {
                const langs = Array.isArray(v.languageSupport) ? v.languageSupport : [];
                return (
                  <tr key={v.voiceId} style={{ borderBottom: "1px solid #F1F5F9" }}>
                    <td style={{ padding: "10px 8px", fontWeight: 600 }}>
                      {v.displayName} {v.isDefault ? <span style={{ fontSize: 11, color: "#721C2A" }}>(Default)</span> : null}
                    </td>
                    <td style={{ padding: "10px 8px", fontFamily: "monospace", fontSize: 12.5 }}>{v.voiceId}</td>
                    <td style={{ padding: "10px 8px", textTransform: "capitalize" }}>{v.gender}</td>
                    <td style={{ padding: "10px 8px" }}>{v.provider} / {v.model}</td>
                    <td style={{ padding: "10px 8px", fontSize: 12, color: "#475569" }}>
                      {langs.length > 0
                        ? `${langs.slice(0, 4).join(", ")} (+${Math.max(0, langs.length - 4)})`
                        : "—"}
                    </td>
                    <td style={{ padding: "10px 8px", color: v.active ? "#15803D" : "#B91C1C", fontWeight: 600 }}>
                      {v.active ? "ACTIVE" : "UNAVAILABLE"}
                    </td>
                  </tr>
                );
              })}
              {data && voiceRegistry.length === 0 ? (
                <tr>
                  <td colSpan={6} style={{ padding: 14, textAlign: "center", color: "#64748B" }}>
                    No voices registered.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>
    </SuperAdminShell>
  );
}
