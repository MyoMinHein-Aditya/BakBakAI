"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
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
  normalizeUsageMonitoringData,
  type UsageMonitoringData,
} from "@/lib/super-admin-api";

export default function SuperAdminUsageMonitoringPage() {
  const { status: authStatus, handleAuthExpired } = useSuperAdminAuth();
  const [data, setData] = useState<UsageMonitoringData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<SectionErrorState | null>(null);
  const [mode, setMode] = useState("ALL");
  const requestGuardRef = useRef(createLatestRequestGuard());

  const load = useCallback(async () => {
    const { signal, isLatest } = requestGuardRef.current.next();
    setLoading(true);
    setError(null);
    try {
      const qs = mode === "ALL" ? "" : `?mode=${encodeURIComponent(mode)}`;
      const next = await fetchSuperAdminJson(
        `/api/v1/super-admin/usage-monitoring${qs}`,
        normalizeUsageMonitoringData,
        { signal, onAuthExpired: handleAuthExpired }
      );
      if (!isLatest()) return;
      setData(next);
    } catch (err) {
      if (isAbortError(err) || !isLatest()) return;
      const classified = classifySuperAdminError(err);
      setError({ kind: classified.kind, message: classified.message });
      notify.error(classified.message);
    } finally {
      if (isLatest()) setLoading(false);
    }
  }, [mode, handleAuthExpired]);

  useEffect(() => {
    if (authStatus !== "authenticated") return;
    void load();
    const guard = requestGuardRef.current;
    return () => guard.abort();
  }, [authStatus, load]);

  const rows = Array.isArray(data?.rows) ? data.rows : [];

  return (
    <SuperAdminShell
      title="Usage Monitoring"
      subtitle="Live & historical STT, LLM, TTS, and telephony consumption across organizations (Demo and Production separated)."
    >
      {error ? <SectionErrorBanner error={error} onRetry={() => void load()} /> : null}
      {loading && !data ? <SectionLoadingBanner label="Loading usage monitoring..." /> : null}

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", marginBottom: 18, flexWrap: "wrap", gap: 12 }}>
        <div style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
          <div style={{ background: "#fff", border: "1px solid #E6E6E6", borderRadius: 12, padding: "12px 18px" }}>
            <div style={{ fontSize: 12, color: "#6B6B6B" }}>Production Calls</div>
            <div style={{ fontSize: 22, fontWeight: 700 }}>{data?.summary.productionCalls ?? 0}</div>
          </div>
          <div style={{ background: "#fff", border: "1px solid #E6E6E6", borderRadius: 12, padding: "12px 18px" }}>
            <div style={{ fontSize: 12, color: "#6B6B6B" }}>Demo Calls</div>
            <div style={{ fontSize: 22, fontWeight: 700, color: "#721C2A" }}>{data?.summary.demoCalls ?? 0}</div>
          </div>
          <div style={{ background: "#fff", border: "1px solid #E6E6E6", borderRadius: 12, padding: "12px 18px" }}>
            <div style={{ fontSize: 12, color: "#6B6B6B" }}>Total Duration</div>
            <div style={{ fontSize: 22, fontWeight: 700 }}>{data?.summary.totalDurationSeconds ?? 0}s</div>
          </div>
        </div>
        <CustomSelect
          id="usage-mode-filter"
          label="Environment Filter"
          value={mode}
          options={[
            { value: "ALL", label: "All Records" },
            { value: "production", label: "Production Only" },
            { value: "demo", label: "Demo Only" },
          ]}
          onChange={setMode}
        />
      </div>

      <section style={{ background: "#fff", border: "1px solid #E6E6E6", borderRadius: 12, padding: 20 }}>
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead>
              <tr style={{ textAlign: "left", borderBottom: "1px solid #E6E6E6", color: "#6B6B6B", fontSize: 12 }}>
                <th style={{ padding: "8px" }}>Time (UTC)</th>
                <th style={{ padding: "8px" }}>Organization</th>
                <th style={{ padding: "8px" }}>Campaign / Event</th>
                <th style={{ padding: "8px" }}>Status</th>
                <th style={{ padding: "8px" }}>Duration</th>
                <th style={{ padding: "8px" }}>LLM Tokens</th>
                <th style={{ padding: "8px" }}>TTS Chars</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.callAttemptId} style={{ borderBottom: "1px solid #F2F2F2" }}>
                  <td style={{ padding: "8px", whiteSpace: "nowrap", color: "#6B6B6B" }}>
                    {new Date(r.createdAt).toISOString().slice(0, 16).replace("T", " ")}
                  </td>
                  <td style={{ padding: "8px", fontWeight: 600 }}>
                    {r.organizationName} {r.isDemo ? <span style={{ color: "#721C2A", fontSize: 11 }}>[DEMO]</span> : null}
                  </td>
                  <td style={{ padding: "8px" }}>{r.campaignName}</td>
                  <td style={{ padding: "8px" }}>{r.status}</td>
                  <td style={{ padding: "8px" }}>{r.durationSeconds}s</td>
                  <td style={{ padding: "8px" }}>{r.llmTokens}</td>
                  <td style={{ padding: "8px" }}>{r.ttsChars}</td>
                </tr>
              ))}
              {data && rows.length === 0 ? (
                <tr>
                  <td colSpan={7} style={{ padding: 14, textAlign: "center", color: "#6B6B6B" }}>
                    No usage records found.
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
