"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { SuperAdminShell } from "@/components/super-admin/SuperAdminShell";
import {
  ConfirmModal,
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
  normalizeOrganizationDetail,
  type OrganizationDetail,
} from "@/lib/super-admin-api";

export default function SuperAdminOrganizationDetailPage() {
  const params = useParams<{ organizationId: string }>();
  const router = useRouter();
  const { status: authStatus, handleAuthExpired } = useSuperAdminAuth();
  const orgId = params?.organizationId ?? "";
  const [data, setData] = useState<OrganizationDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<SectionErrorState | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const requestGuardRef = useRef(createLatestRequestGuard());

  const load = useCallback(async () => {
    if (!orgId) return;
    const { signal, isLatest } = requestGuardRef.current.next();
    setLoading(true);
    setError(null);
    try {
      const next = await fetchSuperAdminJson(
        `/api/v1/super-admin/organizations/${encodeURIComponent(orgId)}`,
        normalizeOrganizationDetail,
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
  }, [orgId, handleAuthExpired]);

  useEffect(() => {
    if (authStatus !== "authenticated") return;
    void load();
    const guard = requestGuardRef.current;
    return () => guard.abort();
  }, [authStatus, load]);

  async function patchOrg(payload: Record<string, unknown>, message: string) {
    try {
      const res = await fetch(`/api/v1/super-admin/organizations/${encodeURIComponent(orgId)}`, {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (res.status === 401) {
        handleAuthExpired();
        return;
      }
      if (!res.ok) throw new Error("Failed to update organization");
      notify.success(message);
      await load();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Update failed");
    }
  }

  async function handleDelete() {
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/super-admin/organizations/${encodeURIComponent(orgId)}`, {
        method: "DELETE",
        credentials: "same-origin",
      });
      if (res.status === 401) {
        handleAuthExpired();
        return;
      }
      if (!res.ok) throw new Error("Failed to archive organization");
      notify.success("Organization soft-deleted and archived.");
      router.replace("/super-admin/organizations");
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Archive failed");
    } finally {
      setBusy(false);
    }
  }

  async function handleAccessWorkspace() {
    if (!data) return;
    const res = await fetch(
      `/api/v1/super-admin/organizations/${encodeURIComponent(data.id)}/workspace-access`,
      { method: "POST", credentials: "same-origin" }
    );
    if (res.status === 401) {
      handleAuthExpired();
      return;
    }
    if (res.ok) {
      window.sessionStorage.setItem(
        "bakbak_sa_workspace",
        JSON.stringify({ organizationId: data.id, organizationName: data.name })
      );
      notify.info(`Workspace context active for ${data.name}`);
      await load();
    }
  }

  const recentActivity = Array.isArray(data?.recentActivity) ? data.recentActivity : [];

  return (
    <SuperAdminShell
      title={data ? data.name : "Organization Detail"}
      subtitle={data ? `Organization ID: ${data.id}` : "Loading organization profile..."}
    >
      <ConfirmModal
        open={confirmDelete}
        title="Archive Organization?"
        message="This performs a recoverable soft-delete and pauses service while preserving financial, call, and audit records."
        confirmLabel="Deactivate & Archive"
        destructive
        busy={busy}
        onCancel={() => setConfirmDelete(false)}
        onConfirm={handleDelete}
      />

      {error ? <SectionErrorBanner error={error} onRetry={() => void load()} /> : null}
      {loading && !data ? <SectionLoadingBanner label="Loading organization detail..." /> : null}

      <div style={{ marginBottom: 16, display: "flex", gap: 10, flexWrap: "wrap" }}>
        <Link href="/super-admin/organizations" style={{ color: "#721C2A", fontSize: 13.5, fontWeight: 600, textDecoration: "none", alignSelf: "center" }}>
          ← Back to Organizations
        </Link>
        {data ? (
          <>
            <button
              type="button"
              onClick={handleAccessWorkspace}
              style={{ padding: "8px 14px", borderRadius: 8, border: "1px solid #93C5FD", background: "#EFF6FF", color: "#1D4ED8", fontSize: 13, fontWeight: 600, cursor: "pointer" }}
            >
              Access Workspace
            </button>
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              style={{ padding: "8px 14px", borderRadius: 8, border: "1px solid #FECACA", background: "#FEF2F2", color: "#B91C1C", fontSize: 13, fontWeight: 600, cursor: "pointer" }}
            >
              Soft Delete Organization
            </button>
          </>
        ) : null}
      </div>

      {data ? (
        <>
          <div style={{ padding: 12, borderRadius: 8, background: "#F8FAFC", border: "1px solid #E2E8F0", fontSize: 12.5, color: "#475569", marginBottom: 18 }}>
            {data.privacyNotice}
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 14, marginBottom: 20 }}>
            <div style={{ background: "#fff", border: "1px solid #E2E8F0", borderRadius: 12, padding: 16 }}>
              <div style={{ fontSize: 12, color: "#64748B", fontWeight: 600 }}>Owner</div>
              <div style={{ fontSize: 15, fontWeight: 700, marginTop: 4 }}>{data.owner.name ?? "—"}</div>
              <div style={{ fontSize: 12.5, color: "#64748B" }}>{data.owner.email ?? "—"}</div>
            </div>
            <div style={{ background: "#fff", border: "1px solid #E2E8F0", borderRadius: 12, padding: 16 }}>
              <div style={{ fontSize: 12, color: "#64748B", fontWeight: 600 }}>Usage Summary</div>
              <div style={{ fontSize: 15, fontWeight: 700, marginTop: 4 }}>
                {data.aggregateUsage.eventsCount} events · {data.aggregateUsage.campaignsCount} campaigns · {data.aggregateUsage.callsCount} calls
              </div>
              <div style={{ fontSize: 12.5, color: "#64748B" }}>
                Duration: {Math.round((data.totalDurationSeconds ?? 0) / 60)} min
              </div>
            </div>
            <div style={{ background: "#fff", border: "1px solid #E2E8F0", borderRadius: 12, padding: 16 }}>
              <div style={{ fontSize: 12, color: "#64748B", fontWeight: 600 }}>Wallet &amp; Billing</div>
              <div style={{ fontSize: 18, fontWeight: 700, marginTop: 4 }}>
                ₹{(data.walletBalancePaise / 100).toFixed(2)}
              </div>
              <div style={{ fontSize: 12.5, color: "#64748B" }}>Billing Status: {data.billingStatus}</div>
            </div>
          </div>

          <section style={{ background: "#fff", border: "1px solid #E2E8F0", borderRadius: 12, padding: 18, marginBottom: 20 }}>
            <h2 style={{ margin: "0 0 14px", fontSize: 16, fontWeight: 700 }}>Administrative Controls</h2>
            <div style={{ display: "flex", gap: 16, flexWrap: "wrap", alignItems: "flex-end" }}>
              <CustomSelect
                id="detail-account-status"
                label="Account Status"
                value={data.status}
                options={[
                  { value: "ACTIVE", label: "ACTIVE" },
                  { value: "INACTIVE", label: "INACTIVE" },
                  { value: "SUSPENDED", label: "SUSPENDED" },
                ]}
                onChange={(v) => patchOrg({ status: v }, `Account status set to ${v}`)}
              />
              <CustomSelect
                id="detail-billing-status"
                label="Billing Status"
                value={data.billingStatus}
                options={[
                  { value: "TRIAL", label: "TRIAL" },
                  { value: "PENDING", label: "PENDING" },
                  { value: "PAID", label: "PAID" },
                  { value: "OVERDUE", label: "OVERDUE" },
                  { value: "PAUSED", label: "PAUSED" },
                ]}
                onChange={(v) => patchOrg({ billingStatus: v }, `Billing status set to ${v}`)}
              />
              <CustomSelect
                id="detail-test-limit"
                label="Test Call Limit (Max 5)"
                value={String(data.testCallLimit)}
                options={[1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: `${n} recipients` }))}
                onChange={(v) => patchOrg({ testCallLimit: Number(v) }, `Test call limit updated to ${v}`)}
              />
              <button
                type="button"
                onClick={() =>
                  patchOrg(
                    { serviceEnabled: !data.serviceEnabled },
                    data.serviceEnabled ? "Organization service paused" : "Organization service resumed"
                  )
                }
                style={{
                  padding: "9px 14px",
                  borderRadius: 8,
                  border: "none",
                  background: data.serviceEnabled ? "#B91C1C" : "#15803D",
                  color: "#fff",
                  fontSize: 13,
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                {data.serviceEnabled ? "Pause Service" : "Resume Service"}
              </button>
            </div>
          </section>

          <section style={{ background: "#fff", border: "1px solid #E2E8F0", borderRadius: 12, padding: 18 }}>
            <h2 style={{ margin: "0 0 12px", fontSize: 16, fontWeight: 700 }}>Recent Administrative Activity</h2>
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, color: "#334155" }}>
              {recentActivity.map((a) => (
                <li key={a.id} style={{ marginBottom: 6 }}>
                  <strong>{a.action}</strong> — {a.actorEmail ?? "System"} ({new Date(a.createdAt).toISOString().slice(0, 19)} UTC)
                </li>
              ))}
              {recentActivity.length === 0 ? <li>No recent administrative activity recorded.</li> : null}
            </ul>
          </section>
        </>
      ) : null}
    </SuperAdminShell>
  );
}
