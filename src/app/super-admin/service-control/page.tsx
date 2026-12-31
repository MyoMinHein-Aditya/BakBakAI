"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { SuperAdminShell } from "@/components/super-admin/SuperAdminShell";
import {
  ConfirmModal,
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
  normalizeServiceControlData,
  type ServiceControlData,
} from "@/lib/super-admin-api";

export default function SuperAdminServiceControlPage() {
  const { status: authStatus, handleAuthExpired } = useSuperAdminAuth();
  const [data, setData] = useState<ServiceControlData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<SectionErrorState | null>(null);
  const [pendingAction, setPendingAction] = useState<
    | { target: "campaign"; id: string; name: string; action: "PAUSE" | "RESUME" }
    | { target: "organization"; id: string; name: string; serviceEnabled: boolean }
    | null
  >(null);
  const [busy, setBusy] = useState(false);
  const requestGuardRef = useRef(createLatestRequestGuard());

  const load = useCallback(async () => {
    const { signal, isLatest } = requestGuardRef.current.next();
    setLoading(true);
    setError(null);
    try {
      const next = await fetchSuperAdminJson(
        "/api/v1/super-admin/service-control",
        normalizeServiceControlData,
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
  }, [handleAuthExpired]);

  useEffect(() => {
    if (authStatus !== "authenticated") return;
    void load();
    const guard = requestGuardRef.current;
    return () => guard.abort();
  }, [authStatus, load]);

  async function confirmPendingAction() {
    if (!pendingAction) return;
    setBusy(true);
    try {
      const body =
        pendingAction.target === "campaign"
          ? { target: "campaign", campaignId: pendingAction.id, action: pendingAction.action }
          : {
              target: "organization",
              organizationId: pendingAction.id,
              serviceEnabled: pendingAction.serviceEnabled,
            };
      const res = await fetch("/api/v1/super-admin/service-control", {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (res.status === 401) {
        handleAuthExpired();
        return;
      }
      if (!res.ok) throw new Error("Service control update failed");
      notify.success(`Updated "${pendingAction.name}".`);
      setPendingAction(null);
      await load();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Update failed");
    } finally {
      setBusy(false);
    }
  }

  const organizations = Array.isArray(data?.organizations) ? data.organizations : [];
  const campaigns = Array.isArray(data?.campaigns) ? data.campaigns : [];

  return (
    <SuperAdminShell
      title="Campaign & Service Control"
      subtitle="Monitor organization campaigns, enforce organization service pause/resume, and verify frozen voice engine limits."
    >
      <ConfirmModal
        open={Boolean(pendingAction)}
        title={
          pendingAction?.target === "campaign"
            ? `${pendingAction.action === "PAUSE" ? "Pause" : "Resume"} Campaign?`
            : `${pendingAction?.serviceEnabled ? "Resume" : "Pause"} Organization Service?`
        }
        message={`Are you sure you want to update "${pendingAction?.name ?? ""}"? Pausing an organization service blocks subsequent campaign dispatches server-side.`}
        confirmLabel="Confirm"
        destructive={
          pendingAction?.target === "campaign"
            ? pendingAction.action === "PAUSE"
            : pendingAction?.serviceEnabled === false
        }
        busy={busy}
        onCancel={() => setPendingAction(null)}
        onConfirm={confirmPendingAction}
      />

      {error ? <SectionErrorBanner error={error} onRetry={() => void load()} /> : null}
      {loading && !data ? <SectionLoadingBanner label="Loading service controls..." /> : null}

      <section style={{ background: "#fff", border: "1px solid #E2E8F0", borderRadius: 12, padding: 18, marginBottom: 20 }}>
        <h2 style={{ margin: "0 0 12px", fontSize: 16, fontWeight: 700 }}>Frozen Voice Engine &amp; Limits</h2>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 12, fontSize: 13.5 }}>
          <div><strong>LLM:</strong> {data?.providers.llmProvider ?? "sarvam"} / {data?.providers.llmModel ?? "sarvam-105b"}</div>
          <div><strong>STT:</strong> {data?.providers.sttProvider ?? "sarvam"} / {data?.providers.sttModel ?? "saaras:v4"}</div>
          <div><strong>TTS:</strong> {data?.providers.ttsProvider ?? "sarvam"} / {data?.providers.ttsModel ?? "bulbul:v4-flash"}</div>
          <div><strong>Max Call Duration:</strong> {data?.limits.maxCallSeconds ?? 60}s</div>
        </div>
      </section>

      <section style={{ background: "#fff", border: "1px solid #E2E8F0", borderRadius: 12, padding: 18, marginBottom: 20 }}>
        <h2 style={{ margin: "0 0 12px", fontSize: 16, fontWeight: 700 }}>Organization Service Controls</h2>
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead>
              <tr style={{ textAlign: "left", borderBottom: "1px solid #E2E8F0", color: "#64748B", fontSize: 12 }}>
                <th style={{ padding: "8px" }}>Organization</th>
                <th style={{ padding: "8px" }}>Account Status</th>
                <th style={{ padding: "8px" }}>Service State</th>
                <th style={{ padding: "8px" }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {organizations.map((org) => (
                <tr key={org.id} style={{ borderBottom: "1px solid #F1F5F9" }}>
                  <td style={{ padding: "10px 8px", fontWeight: 600 }}>{org.name}</td>
                  <td style={{ padding: "10px 8px" }}>{org.status}</td>
                  <td style={{ padding: "10px 8px", fontWeight: 600, color: org.serviceEnabled ? "#15803D" : "#B91C1C" }}>
                    {org.serviceEnabled ? "ACTIVE" : "PAUSED"}
                  </td>
                  <td style={{ padding: "10px 8px" }}>
                    <button
                      type="button"
                      onClick={() =>
                        setPendingAction({
                          target: "organization",
                          id: org.id,
                          name: org.name,
                          serviceEnabled: !org.serviceEnabled,
                        })
                      }
                      style={{ padding: "5px 10px", borderRadius: 6, border: "1px solid #CBD5E1", background: "#fff", fontSize: 12, cursor: "pointer" }}
                    >
                      {org.serviceEnabled ? "Pause Service" : "Resume Service"}
                    </button>
                  </td>
                </tr>
              ))}
              {data && organizations.length === 0 ? (
                <tr>
                  <td colSpan={4} style={{ padding: 14, textAlign: "center", color: "#64748B" }}>
                    No organizations found.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>

      <section style={{ background: "#fff", border: "1px solid #E2E8F0", borderRadius: 12, padding: 18 }}>
        <h2 style={{ margin: "0 0 12px", fontSize: 16, fontWeight: 700 }}>Organization Campaigns</h2>
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead>
              <tr style={{ textAlign: "left", borderBottom: "1px solid #E2E8F0", color: "#64748B", fontSize: 12 }}>
                <th style={{ padding: "8px" }}>Campaign</th>
                <th style={{ padding: "8px" }}>Organization</th>
                <th style={{ padding: "8px" }}>Status</th>
                <th style={{ padding: "8px" }}>Recipients</th>
                <th style={{ padding: "8px" }}>Completed / Failed / Rem</th>
                <th style={{ padding: "8px" }}>Last Activity (UTC)</th>
                <th style={{ padding: "8px" }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {campaigns.map((c) => (
                <tr key={c.id} style={{ borderBottom: "1px solid #F1F5F9" }}>
                  <td style={{ padding: "10px 8px", fontWeight: 600 }}>
                    {c.name}
                    <div style={{ fontSize: 11.5, color: "#64748B", fontWeight: 400 }}>{c.eventTitle}</div>
                  </td>
                  <td style={{ padding: "10px 8px" }}>{c.organizationName}</td>
                  <td style={{ padding: "10px 8px", fontWeight: 600 }}>{c.status}</td>
                  <td style={{ padding: "10px 8px" }}>{c.totalRecipients}</td>
                  <td style={{ padding: "10px 8px" }}>
                    {c.completedCalls} / {c.failedCalls} / {c.remainingRecipients}
                  </td>
                  <td style={{ padding: "10px 8px", fontSize: 12, color: "#475569" }}>
                    {new Date(c.lastActivityAt).toISOString().slice(0, 16).replace("T", " ")}
                  </td>
                  <td style={{ padding: "10px 8px" }}>
                    {c.status === "PAUSED" ? (
                      <button
                        type="button"
                        onClick={() => setPendingAction({ target: "campaign", id: c.id, name: c.name, action: "RESUME" })}
                        style={{ padding: "5px 10px", borderRadius: 6, border: "1px solid #15803D", background: "#F0FDF4", color: "#15803D", fontSize: 12, cursor: "pointer" }}
                      >
                        Resume
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setPendingAction({ target: "campaign", id: c.id, name: c.name, action: "PAUSE" })}
                        style={{ padding: "5px 10px", borderRadius: 6, border: "1px solid #CBD5E1", background: "#fff", fontSize: 12, cursor: "pointer" }}
                      >
                        Pause
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {data && campaigns.length === 0 ? (
                <tr>
                  <td colSpan={7} style={{ padding: 14, textAlign: "center", color: "#64748B" }}>
                    No campaigns found.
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
