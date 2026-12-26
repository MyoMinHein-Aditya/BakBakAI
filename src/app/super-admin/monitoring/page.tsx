"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { SuperAdminShell } from "@/components/super-admin/SuperAdminShell";
import {
  SectionErrorBanner,
  SectionLoadingBanner,
  type SectionErrorState,
  notify,
} from "@/components/super-admin/AdminControls";
import { useSuperAdminAuth } from "@/components/super-admin/SuperAdminAuthProvider";
import { formatIstDateTime } from "@/lib/datetime";
import {
  classifySuperAdminError,
  createLatestRequestGuard,
  fetchSuperAdminJson,
  isAbortError,
  normalizeAuditLogsList,
  normalizeMonitoringData,
  normalizeServiceControlData,
  type AuditLogItem,
  type MonitoringData,
  type ServiceControlData,
} from "@/lib/super-admin-api";

function StatusPill({ status }: { status: string }) {
  const styles: Record<string, { bg: string; color: string; border: string }> = {
    healthy: { bg: "#ECFDF5", color: "#065F46", border: "#A7F3D0" },
    degraded: { bg: "#FFFBEB", color: "#92400E", border: "#FDE68A" },
    unavailable: { bg: "#FEF2F2", color: "#991B1B", border: "#FECACA" },
    unknown: { bg: "#F1F5F9", color: "#475569", border: "#CBD5E1" },
  };
  const s = styles[status] ?? { bg: "#F1F5F9", color: "#475569", border: "#CBD5E1" };
  return (
    <span
      style={{
        display: "inline-block",
        padding: "2px 8px",
        borderRadius: 999,
        fontSize: 11.5,
        fontWeight: 700,
        background: s.bg,
        color: s.color,
        border: `1px solid ${s.border}`,
        textTransform: "uppercase",
      }}
    >
      {status}
    </span>
  );
}

export default function SuperAdminMonitoringPage() {
  const { status: authStatus, handleAuthExpired } = useSuperAdminAuth();
  const [tab, setTab] = useState<"health" | "campaigns" | "audit">("health");

  const [monitoring, setMonitoring] = useState<MonitoringData | null>(null);
  const [healthLoading, setHealthLoading] = useState(false);
  const [healthError, setHealthError] = useState<SectionErrorState | null>(null);
  const [severity, setSeverity] = useState("ALL");
  const [moduleFilter, setModuleFilter] = useState("ALL");

  const [serviceControl, setServiceControl] = useState<ServiceControlData | null>(null);
  const [campaignsLoading, setCampaignsLoading] = useState(false);
  const [campaignsError, setCampaignsError] = useState<SectionErrorState | null>(null);

  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);
  const [auditLoaded, setAuditLoaded] = useState(false);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState<SectionErrorState | null>(null);
  const [auditQuery, setAuditQuery] = useState("");
  const [auditPage, setAuditPage] = useState(1);
  const [auditTotalPages, setAuditTotalPages] = useState(1);

  const healthGuardRef = useRef(createLatestRequestGuard());
  const campaignsGuardRef = useRef(createLatestRequestGuard());
  const auditGuardRef = useRef(createLatestRequestGuard());

  const loadHealth = useCallback(async () => {
    const { signal, isLatest } = healthGuardRef.current.next();
    setHealthLoading(true);
    setHealthError(null);
    try {
      const params = new URLSearchParams();
      if (severity !== "ALL") params.set("severity", severity);
      if (moduleFilter !== "ALL") params.set("module", moduleFilter);
      const next = await fetchSuperAdminJson(
        `/api/v1/super-admin/monitoring?${params.toString()}`,
        normalizeMonitoringData,
        { signal, onAuthExpired: handleAuthExpired }
      );
      if (!isLatest()) return;
      setMonitoring(next);
    } catch (err) {
      if (isAbortError(err) || !isLatest()) return;
      const classified = classifySuperAdminError(err);
      setHealthError({ kind: classified.kind, message: classified.message });
      notify.error(classified.message);
    } finally {
      if (isLatest()) setHealthLoading(false);
    }
  }, [moduleFilter, severity, handleAuthExpired]);

  const loadCampaigns = useCallback(async () => {
    const { signal, isLatest } = campaignsGuardRef.current.next();
    setCampaignsLoading(true);
    setCampaignsError(null);
    try {
      const next = await fetchSuperAdminJson(
        "/api/v1/super-admin/service-control",
        normalizeServiceControlData,
        { signal, onAuthExpired: handleAuthExpired }
      );
      if (!isLatest()) return;
      setServiceControl(next);
    } catch (err) {
      if (isAbortError(err) || !isLatest()) return;
      const classified = classifySuperAdminError(err);
      setCampaignsError({ kind: classified.kind, message: classified.message });
      notify.error(classified.message);
    } finally {
      if (isLatest()) setCampaignsLoading(false);
    }
  }, [handleAuthExpired]);

  const loadAudit = useCallback(async () => {
    const { signal, isLatest } = auditGuardRef.current.next();
    setAuditLoading(true);
    setAuditError(null);
    try {
      const params = new URLSearchParams({ page: String(auditPage), pageSize: "20" });
      if (auditQuery.trim()) params.set("q", auditQuery.trim());
      const next = await fetchSuperAdminJson(
        `/api/v1/super-admin/audit-logs?${params.toString()}`,
        normalizeAuditLogsList,
        { signal, onAuthExpired: handleAuthExpired }
      );
      if (!isLatest()) return;
      setAuditLogs(next.items);
      setAuditTotalPages(next.pagination.totalPages);
      setAuditLoaded(true);
    } catch (err) {
      if (isAbortError(err) || !isLatest()) return;
      const classified = classifySuperAdminError(err);
      setAuditError({ kind: classified.kind, message: classified.message });
      notify.error(classified.message);
    } finally {
      if (isLatest()) setAuditLoading(false);
    }
  }, [auditPage, auditQuery, handleAuthExpired]);

  useEffect(() => {
    if (authStatus !== "authenticated") return;
    if (tab === "health") void loadHealth();
    if (tab === "campaigns") void loadCampaigns();
    if (tab === "audit") void loadAudit();
  }, [authStatus, tab, loadHealth, loadCampaigns, loadAudit]);

  useEffect(() => {
    const healthGuard = healthGuardRef.current;
    const campaignsGuard = campaignsGuardRef.current;
    const auditGuard = auditGuardRef.current;
    return () => {
      healthGuard.abort();
      campaignsGuard.abort();
      auditGuard.abort();
    };
  }, []);

  async function toggleCampaign(campaignId: string, action: "PAUSE" | "RESUME") {
    try {
      const res = await fetch("/api/v1/super-admin/service-control", {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ target: "campaign", campaignId, action }),
      });
      if (res.status === 401) {
        handleAuthExpired();
        return;
      }
      if (!res.ok) throw new Error("Failed to update campaign");
      notify.success(`Campaign ${action === "PAUSE" ? "paused" : "resumed"}.`);
      await loadCampaigns();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Action failed");
    }
  }

  async function toggleOrgService(organizationId: string, serviceEnabled: boolean) {
    try {
      const res = await fetch("/api/v1/super-admin/service-control", {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ target: "organization", organizationId, serviceEnabled }),
      });
      if (res.status === 401) {
        handleAuthExpired();
        return;
      }
      if (!res.ok) throw new Error("Failed to update organization service");
      notify.success(`Organization service ${serviceEnabled ? "resumed" : "paused"}.`);
      await loadCampaigns();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Action failed");
    }
  }

  const services = Array.isArray(monitoring?.services) ? monitoring.services : [];
  const recentErrors = Array.isArray(monitoring?.recentErrors) ? monitoring.recentErrors : [];
  const recentWebhookFailures = Array.isArray(monitoring?.recentWebhookFailures)
    ? monitoring.recentWebhookFailures
    : [];
  const campaigns = Array.isArray(serviceControl?.campaigns) ? serviceControl.campaigns : [];
  const organizations = Array.isArray(serviceControl?.organizations)
    ? serviceControl.organizations
    : [];
  const safeAuditLogs = Array.isArray(auditLogs) ? auditLogs : [];

  return (
    <SuperAdminShell
      title="Monitoring & Logs"
      subtitle="Infrastructure health, HTTP 400/500 errors, webhook failures, campaign processing, and audit trail (Asia/Kolkata)."
    >
      <div style={{ display: "flex", gap: 8, marginBottom: 18, borderBottom: "1px solid #E2E8F0", paddingBottom: 10 }}>
        {[
          { id: "health" as const, label: "System Health & Errors" },
          { id: "campaigns" as const, label: "Campaign & Service Control" },
          { id: "audit" as const, label: "Audit Logs" },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            style={{
              padding: "8px 14px",
              borderRadius: 8,
              border: tab === t.id ? "1px solid #721C2A" : "1px solid #E2E8F0",
              background: tab === t.id ? "#721C2A" : "#FFFFFF",
              color: tab === t.id ? "#FFFFFF" : "#334155",
              fontSize: 13,
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === "health" ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          {healthError ? <SectionErrorBanner error={healthError} onRetry={() => void loadHealth()} /> : null}
          {healthLoading && !monitoring ? <SectionLoadingBanner label="Loading system health & errors..." /> : null}

          <section style={{ background: "#fff", border: "1px solid #E2E8F0", borderRadius: 10, padding: 18 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
              <h2 style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>Infrastructure & Provider Readiness</h2>
              <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                <span style={{ fontSize: 12, color: "#64748B" }}>
                  Checked: {monitoring?.checkedAt ? formatIstDateTime(monitoring.checkedAt) : "—"}
                </span>
                <button
                  type="button"
                  onClick={() => void loadHealth()}
                  style={{ padding: "5px 10px", borderRadius: 6, border: "1px solid #CBD5E1", background: "#F8FAFC", fontSize: 12, fontWeight: 600, cursor: "pointer" }}
                >
                  Refresh
                </button>
              </div>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 10 }}>
              {services.map((svc) => (
                <div key={svc.name} style={{ border: "1px solid #E2E8F0", borderRadius: 8, padding: 12 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                    <strong style={{ fontSize: 13.5 }}>{svc.name}</strong>
                    <StatusPill status={svc.status} />
                  </div>
                  <div style={{ fontSize: 12, color: "#64748B" }}>{svc.detail}</div>
                </div>
              ))}
            </div>
          </section>

          <section style={{ background: "#fff", border: "1px solid #E2E8F0", borderRadius: 10, padding: 18 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10, marginBottom: 12 }}>
              <h2 style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>Recent HTTP 400 / 500 API Errors</h2>
              <div style={{ display: "flex", gap: 8 }}>
                <select
                  value={severity}
                  onChange={(e) => setSeverity(e.target.value)}
                  style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #CBD5E1", fontSize: 12.5 }}
                >
                  <option value="ALL">All Severities</option>
                  <option value="server_error">HTTP 5xx (Server)</option>
                  <option value="client_error">HTTP 4xx (Client)</option>
                </select>
                <select
                  value={moduleFilter}
                  onChange={(e) => setModuleFilter(e.target.value)}
                  style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #CBD5E1", fontSize: 12.5 }}
                >
                  <option value="ALL">All Modules</option>
                  <option value="organizations">Organizations</option>
                  <option value="billing">Billing</option>
                  <option value="provider-costs">Provider Costs</option>
                  <option value="monitoring">Monitoring</option>
                  <option value="auth">Auth</option>
                  <option value="webhooks">Webhooks</option>
                  <option value="campaigns">Campaigns</option>
                </select>
              </div>
            </div>
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12.5 }}>
                <thead>
                  <tr style={{ textAlign: "left", borderBottom: "1px solid #E2E8F0", color: "#64748B" }}>
                    <th style={{ padding: "8px" }}>Time (IST)</th>
                    <th style={{ padding: "8px" }}>Status</th>
                    <th style={{ padding: "8px" }}>Module</th>
                    <th style={{ padding: "8px" }}>Endpoint</th>
                    <th style={{ padding: "8px" }}>Category / Details</th>
                    <th style={{ padding: "8px" }}>Request ID</th>
                  </tr>
                </thead>
                <tbody>
                  {recentErrors.map((err) => (
                    <tr key={err.id} style={{ borderBottom: "1px solid #F1F5F9" }}>
                      <td style={{ padding: "8px", whiteSpace: "nowrap" }}>{formatIstDateTime(err.timestamp)}</td>
                      <td style={{ padding: "8px", fontWeight: 700, color: err.statusCode >= 500 ? "#991B1B" : "#92400E" }}>
                        {err.statusCode}
                      </td>
                      <td style={{ padding: "8px" }}>{err.module}</td>
                      <td style={{ padding: "8px", fontFamily: "monospace" }}>
                        {err.method} {err.endpoint}
                      </td>
                      <td style={{ padding: "8px" }}>
                        <strong>{err.errorCategory}:</strong> {err.safeMessage}
                      </td>
                      <td style={{ padding: "8px", fontFamily: "monospace", fontSize: 11 }}>{(err.requestId ?? "").slice(0, 12)}</td>
                    </tr>
                  ))}
                  {monitoring && recentErrors.length === 0 ? (
                    <tr>
                      <td colSpan={6} style={{ padding: 14, textAlign: "center", color: "#64748B" }}>
                        No HTTP 400/500 errors recorded since server start.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </section>

          <section style={{ background: "#fff", border: "1px solid #E2E8F0", borderRadius: 10, padding: 18 }}>
            <h2 style={{ margin: "0 0 10px", fontSize: 15, fontWeight: 700 }}>Webhook Failures</h2>
            {recentWebhookFailures.length > 0 ? (
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12.5 }}>
                <thead>
                  <tr style={{ textAlign: "left", borderBottom: "1px solid #E2E8F0", color: "#64748B" }}>
                    <th style={{ padding: "8px" }}>Time (IST)</th>
                    <th style={{ padding: "8px" }}>Provider</th>
                    <th style={{ padding: "8px" }}>Event</th>
                    <th style={{ padding: "8px" }}>Status</th>
                    <th style={{ padding: "8px" }}>Error</th>
                  </tr>
                </thead>
                <tbody>
                  {recentWebhookFailures.map((w) => (
                    <tr key={w.id} style={{ borderBottom: "1px solid #F1F5F9" }}>
                      <td style={{ padding: "8px" }}>{formatIstDateTime(w.receivedAt)}</td>
                      <td style={{ padding: "8px" }}>{w.provider}</td>
                      <td style={{ padding: "8px" }}>{w.eventType}</td>
                      <td style={{ padding: "8px", color: "#991B1B", fontWeight: 600 }}>{w.status}</td>
                      <td style={{ padding: "8px" }}>{w.errorMessage}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p style={{ margin: 0, fontSize: 13, color: "#64748B" }}>No webhook failures recorded.</p>
            )}
          </section>
        </div>
      ) : null}

      {tab === "campaigns" ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          {campaignsError ? <SectionErrorBanner error={campaignsError} onRetry={() => void loadCampaigns()} /> : null}
          {campaignsLoading && !serviceControl ? <SectionLoadingBanner label="Loading campaign & service controls..." /> : null}

          <section style={{ background: "#fff", border: "1px solid #E2E8F0", borderRadius: 10, padding: 18 }}>
            <h2 style={{ margin: "0 0 12px", fontSize: 15, fontWeight: 700 }}>Campaign Processing</h2>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
              <thead>
                <tr style={{ textAlign: "left", borderBottom: "1px solid #E2E8F0", color: "#64748B" }}>
                  <th style={{ padding: "8px" }}>Campaign</th>
                  <th style={{ padding: "8px" }}>Organization</th>
                  <th style={{ padding: "8px" }}>Status</th>
                  <th style={{ padding: "8px" }}>Jobs</th>
                  <th style={{ padding: "8px" }}>Control</th>
                </tr>
              </thead>
              <tbody>
                {campaigns.map((c) => (
                  <tr key={c.id} style={{ borderBottom: "1px solid #F1F5F9" }}>
                    <td style={{ padding: "8px", fontWeight: 600 }}>{c.name}</td>
                    <td style={{ padding: "8px" }}>{c.organizationName}</td>
                    <td style={{ padding: "8px" }}>{c.status}</td>
                    <td style={{ padding: "8px" }}>{c.jobsCount}</td>
                    <td style={{ padding: "8px" }}>
                      {c.status === "ACTIVE" ? (
                        <button
                          type="button"
                          onClick={() => void toggleCampaign(c.id, "PAUSE")}
                          style={{ padding: "4px 10px", borderRadius: 6, border: "1px solid #FECACA", background: "#FEF2F2", color: "#991B1B", fontSize: 12, cursor: "pointer" }}
                        >
                          Pause
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void toggleCampaign(c.id, "RESUME")}
                          style={{ padding: "4px 10px", borderRadius: 6, border: "1px solid #A7F3D0", background: "#ECFDF5", color: "#065F46", fontSize: 12, cursor: "pointer" }}
                        >
                          Resume
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                {serviceControl && campaigns.length === 0 ? (
                  <tr>
                    <td colSpan={5} style={{ padding: 14, textAlign: "center", color: "#64748B" }}>
                      No campaigns found.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </section>

          <section style={{ background: "#fff", border: "1px solid #E2E8F0", borderRadius: 10, padding: 18 }}>
            <h2 style={{ margin: "0 0 12px", fontSize: 15, fontWeight: 700 }}>Organization Service Status</h2>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
              <thead>
                <tr style={{ textAlign: "left", borderBottom: "1px solid #E2E8F0", color: "#64748B" }}>
                  <th style={{ padding: "8px" }}>Organization</th>
                  <th style={{ padding: "8px" }}>Status</th>
                  <th style={{ padding: "8px" }}>Service</th>
                  <th style={{ padding: "8px" }}>Control</th>
                </tr>
              </thead>
              <tbody>
                {organizations.map((o) => (
                  <tr key={o.id} style={{ borderBottom: "1px solid #F1F5F9" }}>
                    <td style={{ padding: "8px", fontWeight: 600 }}>{o.name}</td>
                    <td style={{ padding: "8px" }}>{o.status}</td>
                    <td style={{ padding: "8px" }}>{o.serviceEnabled ? "ACTIVE" : "PAUSED"}</td>
                    <td style={{ padding: "8px" }}>
                      <button
                        type="button"
                        onClick={() => void toggleOrgService(o.id, !o.serviceEnabled)}
                        style={{ padding: "4px 10px", borderRadius: 6, border: "1px solid #CBD5E1", background: "#fff", fontSize: 12, cursor: "pointer" }}
                      >
                        {o.serviceEnabled ? "Suspend" : "Resume"}
                      </button>
                    </td>
                  </tr>
                ))}
                {serviceControl && organizations.length === 0 ? (
                  <tr>
                    <td colSpan={4} style={{ padding: 14, textAlign: "center", color: "#64748B" }}>
                      No organizations found.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </section>
        </div>
      ) : null}

      {tab === "audit" ? (
        <section style={{ background: "#fff", border: "1px solid #E2E8F0", borderRadius: 10, padding: 18 }}>
          {auditError ? <SectionErrorBanner error={auditError} onRetry={() => void loadAudit()} /> : null}
          {auditLoading && !auditLoaded ? <SectionLoadingBanner label="Loading audit logs..." /> : null}
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, marginBottom: 12 }}>
            <h2 style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>Append-Only Audit Trail</h2>
            <input
              value={auditQuery}
              onChange={(e) => {
                setAuditQuery(e.target.value);
                setAuditPage(1);
              }}
              placeholder="Search action or entity..."
              style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #CBD5E1", fontSize: 12.5, width: 240 }}
            />
          </div>
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12.5 }}>
              <thead>
                <tr style={{ textAlign: "left", borderBottom: "1px solid #E2E8F0", color: "#64748B" }}>
                  <th style={{ padding: "8px" }}>Timestamp (IST)</th>
                  <th style={{ padding: "8px" }}>Action</th>
                  <th style={{ padding: "8px" }}>Resource</th>
                  <th style={{ padding: "8px" }}>Actor</th>
                  <th style={{ padding: "8px" }}>IP</th>
                </tr>
              </thead>
              <tbody>
                {safeAuditLogs.map((log) => (
                  <tr key={log.id} style={{ borderBottom: "1px solid #F1F5F9" }}>
                    <td style={{ padding: "8px", whiteSpace: "nowrap" }}>{formatIstDateTime(log.createdAt)}</td>
                    <td style={{ padding: "8px", fontWeight: 600 }}>{log.action}</td>
                    <td style={{ padding: "8px", fontFamily: "monospace" }}>
                      {log.entityType}:{(log.entityId ?? "").slice(0, 12)}
                    </td>
                    <td style={{ padding: "8px" }}>{log.adminEmail ?? "system"}</td>
                    <td style={{ padding: "8px", color: "#64748B" }}>{log.ipAddress ?? "—"}</td>
                  </tr>
                ))}
                {auditLoaded && safeAuditLogs.length === 0 ? (
                  <tr>
                    <td colSpan={5} style={{ padding: 14, textAlign: "center", color: "#64748B" }}>
                      No audit records match your filter.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 12 }}>
            <button
              type="button"
              disabled={auditPage <= 1}
              onClick={() => setAuditPage((p) => Math.max(1, p - 1))}
              style={{ padding: "5px 10px", borderRadius: 6, border: "1px solid #CBD5E1", background: "#fff", fontSize: 12 }}
            >
              Previous
            </button>
            <span style={{ fontSize: 12.5, alignSelf: "center" }}>
              Page {auditPage} of {auditTotalPages}
            </span>
            <button
              type="button"
              disabled={auditPage >= auditTotalPages}
              onClick={() => setAuditPage((p) => p + 1)}
              style={{ padding: "5px 10px", borderRadius: 6, border: "1px solid #CBD5E1", background: "#fff", fontSize: 12 }}
            >
              Next
            </button>
          </div>
        </section>
      ) : null}
    </SuperAdminShell>
  );
}
