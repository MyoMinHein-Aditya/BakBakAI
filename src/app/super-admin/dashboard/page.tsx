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
import { formatIstDateTime } from "@/lib/datetime";
import {
  classifySuperAdminError,
  createLatestRequestGuard,
  fetchSuperAdminJson,
  isAbortError,
  normalizeOverviewData,
  type OverviewData,
} from "@/lib/super-admin-api";

function HealthBadge({ label, state }: { label: string; state: string }) {
  const isOk = state === "healthy" || state === "ok";
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
        padding: "4px 10px",
        borderRadius: 999,
        fontSize: 12,
        fontWeight: 600,
        background: isOk ? "#ECFDF5" : "#FEF2F2",
        color: isOk ? "#065F46" : "#991B1B",
        border: `1px solid ${isOk ? "#A7F3D0" : "#FECACA"}`,
      }}
    >
      <span
        style={{
          width: 7,
          height: 7,
          borderRadius: "50%",
          background: isOk ? "#10B981" : "#EF4444",
        }}
      />
      {label}: {state}
    </span>
  );
}

export default function SuperAdminDashboardPage() {
  const { status: authStatus, handleAuthExpired } = useSuperAdminAuth();
  const [data, setData] = useState<OverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<SectionErrorState | null>(null);
  const [days, setDays] = useState("14");
  const requestGuardRef = useRef(createLatestRequestGuard());

  const loadOverview = useCallback(async () => {
    const { signal, isLatest } = requestGuardRef.current.next();
    setLoading(true);
    setError(null);
    try {
      const next = await fetchSuperAdminJson(
        `/api/v1/super-admin/overview?days=${encodeURIComponent(days)}`,
        normalizeOverviewData,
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
      if (isLatest()) {
        setLoading(false);
      }
    }
  }, [days, handleAuthExpired]);

  useEffect(() => {
    if (authStatus !== "authenticated") return;
    void loadOverview();
    const guard = requestGuardRef.current;
    return () => guard.abort();
  }, [authStatus, loadOverview]);

  const providerSummaryValue =
    data?.providerCostSummary && data.providerCostSummary.recordCount > 0
      ? data.providerCostSummary.reconciledProviderCostPaise !== null
        ? `₹${(data.providerCostSummary.reconciledProviderCostPaise / 100).toFixed(2)} (Reconciled)`
        : data.providerCostSummary.estimatedProviderCostPaise !== null
          ? `₹${(data.providerCostSummary.estimatedProviderCostPaise / 100).toFixed(2)} (Est.)`
          : "Unavailable"
      : "Unavailable";

  const kpis = data
    ? [
        {
          label: "Organizations",
          value: `${data.counts.totalOrganizations}`,
          hint: `${data.counts.activeOrganizations} active · ${data.counts.suspendedOrganizations} suspended`,
        },
        {
          label: "Platform Calls",
          value: `${data.aggregateUsage.totalCalls}`,
          hint: `${data.aggregateUsage.successfulCalls} ok · ${data.aggregateUsage.failedCalls} failed · ${data.aggregateUsage.pendingCalls} pending`,
        },
        {
          label: "Call Usage",
          value: `${Math.round(data.aggregateUsage.totalCallDurationSeconds / 60)} min`,
          hint: `${data.aggregateUsage.totalEvents} events · ${data.aggregateUsage.totalRegisteredUsers} users`,
        },
        {
          label: "Customer Billing",
          value: `₹${(data.aggregateUsage.totalBilledPaise / 100).toFixed(2)}`,
          hint: `${data.aggregateUsage.pendingPaymentsCount} pending (₹${(data.aggregateUsage.pendingPaymentsPaise / 100).toFixed(2)})`,
        },
        {
          label: "Provider Cost",
          value: providerSummaryValue,
          hint: `${data.providerCostSummary?.recordCount ?? 0} cost records`,
        },
      ]
    : [];

  const dailySeries = Array.isArray(data?.dailySeries) ? data.dailySeries : [];
  const recentCriticalAlerts = Array.isArray(data?.recentCriticalAlerts)
    ? data.recentCriticalAlerts
    : [];
  const recentOrganizations = Array.isArray(data?.recentOrganizations)
    ? data.recentOrganizations
    : [];
  const maxCalls = Math.max(1, ...dailySeries.map((d) => d.calls));

  return (
    <SuperAdminShell
      title="Overview"
      subtitle="Platform-wide organizations, calls, billing, provider cost, and system health (Asia/Kolkata)."
    >
      {error ? <SectionErrorBanner error={error} onRetry={() => void loadOverview()} /> : null}
      {loading && !data ? <SectionLoadingBanner label="Loading platform overview..." /> : null}

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12, marginBottom: 16 }}>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          {data?.systemHealth ? (
            <>
              <HealthBadge label="Next.js" state={data.systemHealth.nextjs} />
              <HealthBadge label="PostgreSQL" state={data.systemHealth.postgres} />
              <HealthBadge label="Redis" state={data.systemHealth.redis} />
              <Link
                href="/super-admin/monitoring"
                style={{ fontSize: 12, fontWeight: 600, color: "#721C2A", textDecoration: "none", marginLeft: 4 }}
              >
                {data.systemHealth.recentErrorsCount} recent 4xx/5xx →
              </Link>
            </>
          ) : null}
        </div>
        <CustomSelect
          id="dashboard-date-range"
          label="Trend Range"
          value={days}
          options={[
            { value: "7", label: "Last 7 Days" },
            { value: "14", label: "Last 14 Days" },
            { value: "30", label: "Last 30 Days" },
            { value: "90", label: "Last 90 Days" },
          ]}
          onChange={setDays}
        />
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(195px, 1fr))", gap: 12, marginBottom: 20 }}>
        {kpis.map((item) => (
          <div key={item.label} style={{ background: "#fff", border: "1px solid #E2E8F0", borderRadius: 10, padding: 14 }}>
            <div style={{ fontSize: 12, color: "#64748B", fontWeight: 600 }}>{item.label}</div>
            <div style={{ fontSize: 22, fontWeight: 700, marginTop: 4, color: "#0F172A" }}>{item.value}</div>
            <div style={{ fontSize: 11.5, color: "#64748B", marginTop: 4 }}>{item.hint}</div>
          </div>
        ))}
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: 16, marginBottom: 20 }}>
        <section style={{ background: "#fff", border: "1px solid #E2E8F0", borderRadius: 10, padding: 18 }}>
          <h2 style={{ margin: "0 0 10px", fontSize: 15, fontWeight: 700 }}>Daily Call Volume (IST)</h2>
          {dailySeries.length > 0 ? (
            <svg viewBox="0 0 420 130" style={{ width: "100%", height: 135 }} role="img" aria-label="Daily call volume bar chart">
              {dailySeries.map((d, idx) => {
                const barW = Math.max(12, Math.floor(380 / dailySeries.length) - 4);
                const x = 20 + idx * (barW + 4);
                const h = Math.round((d.calls / maxCalls) * 90);
                return (
                  <g key={d.date}>
                    <rect x={x} y={105 - h} width={barW} height={h} rx={4} fill="#721C2A" />
                    <text x={x + barW / 2} y={122} textAnchor="middle" fontSize="9" fill="#64748B">
                      {d.date.slice(5)}
                    </text>
                  </g>
                );
              })}
            </svg>
          ) : (
            <p style={{ color: "#64748B", fontSize: 13, margin: 0 }}>
              {loading && !data ? "Loading daily call volume..." : "No call records in the selected range."}
            </p>
          )}
        </section>

        <section style={{ background: "#fff", border: "1px solid #E2E8F0", borderRadius: 10, padding: 18 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
            <h2 style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>Recent Critical Alerts</h2>
            <Link href="/super-admin/monitoring" style={{ fontSize: 12.5, fontWeight: 600, color: "#721C2A", textDecoration: "none" }}>
              Monitoring &amp; Logs →
            </Link>
          </div>
          {recentCriticalAlerts.length > 0 ? (
            <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 8 }}>
              {recentCriticalAlerts.map((a) => (
                <li key={a.id} style={{ padding: 8, borderRadius: 8, background: "#FEF2F2", border: "1px solid #FECACA", fontSize: 12 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 700, color: "#991B1B" }}>
                    <span>HTTP {a.statusCode} · {a.module}</span>
                    <span>{formatIstDateTime(a.timestamp)}</span>
                  </div>
                  <div style={{ color: "#7F1D1D", marginTop: 2 }}>{a.endpoint} — {a.safeMessage}</div>
                </li>
              ))}
            </ul>
          ) : (
            <p style={{ color: "#64748B", fontSize: 13, margin: 0 }}>No recent HTTP 400/500 alerts recorded.</p>
          )}
        </section>
      </div>

      <section style={{ background: "#fff", border: "1px solid #E2E8F0", borderRadius: 10, padding: 18 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
          <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>Organizations</h2>
          <Link href="/super-admin/organizations" style={{ color: "#721C2A", fontSize: 13, fontWeight: 600, textDecoration: "none" }}>
            Manage all organizations →
          </Link>
        </div>

        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead>
              <tr style={{ textAlign: "left", borderBottom: "1px solid #E2E8F0", color: "#64748B", fontSize: 12 }}>
                <th style={{ padding: "8px" }}>Organization</th>
                <th style={{ padding: "8px" }}>Status</th>
                <th style={{ padding: "8px" }}>Billing</th>
                <th style={{ padding: "8px" }}>Service</th>
                <th style={{ padding: "8px" }}>Owner</th>
                <th style={{ padding: "8px" }}>Events</th>
                <th style={{ padding: "8px" }}>Last Active (IST)</th>
                <th style={{ padding: "8px" }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {recentOrganizations.map((org) => (
                <tr key={org.id} style={{ borderBottom: "1px solid #F1F5F9" }}>
                  <td style={{ padding: "8px", fontWeight: 600 }}>{org.name}</td>
                  <td style={{ padding: "8px" }}>{org.status}</td>
                  <td style={{ padding: "8px" }}>{org.billingStatus ?? "TRIAL"}</td>
                  <td style={{ padding: "8px" }}>{org.serviceEnabled === false ? "PAUSED" : "ACTIVE"}</td>
                  <td style={{ padding: "8px", color: "#64748B" }}>{org.ownerEmail ?? "—"}</td>
                  <td style={{ padding: "8px" }}>{org.eventsCount}</td>
                  <td style={{ padding: "8px", color: "#64748B" }}>{formatIstDateTime(org.lastActiveAt ?? org.createdAt)}</td>
                  <td style={{ padding: "8px" }}>
                    <Link href={`/super-admin/organizations/${org.id}`} style={{ color: "#721C2A", fontWeight: 600, textDecoration: "none" }}>
                      Manage
                    </Link>
                  </td>
                </tr>
              ))}
              {data && recentOrganizations.length === 0 ? (
                <tr>
                  <td colSpan={8} style={{ padding: 14, textAlign: "center", color: "#64748B" }}>
                    No organizations found.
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
