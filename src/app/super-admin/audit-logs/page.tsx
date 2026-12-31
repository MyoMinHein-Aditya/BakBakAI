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
  normalizeAuditLogsList,
  type AuditLogItem,
} from "@/lib/super-admin-api";

export default function SuperAdminAuditLogsPage() {
  const { status: authStatus, handleAuthExpired } = useSuperAdminAuth();
  const [items, setItems] = useState<AuditLogItem[]>([]);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<SectionErrorState | null>(null);
  const [q, setQ] = useState("");
  const [entityType, setEntityType] = useState("ALL");
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const requestGuardRef = useRef(createLatestRequestGuard());

  const load = useCallback(async () => {
    const { signal, isLatest } = requestGuardRef.current.next();
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({ page: String(page), pageSize: "20" });
    if (q.trim()) params.set("q", q.trim());
    if (entityType !== "ALL") params.set("entityType", entityType);
    try {
      const data = await fetchSuperAdminJson(
        `/api/v1/super-admin/audit-logs?${params.toString()}`,
        normalizeAuditLogsList,
        { signal, onAuthExpired: handleAuthExpired }
      );
      if (!isLatest()) return;
      setItems(data.items);
      setTotalPages(data.pagination.totalPages);
      setHasLoaded(true);
    } catch (err) {
      if (isAbortError(err) || !isLatest()) return;
      const classified = classifySuperAdminError(err);
      setError({ kind: classified.kind, message: classified.message });
      notify.error(classified.message);
    } finally {
      if (isLatest()) setLoading(false);
    }
  }, [page, q, entityType, handleAuthExpired]);

  useEffect(() => {
    if (authStatus !== "authenticated") return;
    void load();
    const guard = requestGuardRef.current;
    return () => guard.abort();
  }, [authStatus, load]);

  const safeItems = Array.isArray(items) ? items : [];

  return (
    <SuperAdminShell
      title="Audit Logs"
      subtitle="Append-only administrative audit trail (timestamps in UTC). Audit records cannot be edited or deleted."
    >
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "flex-end", marginBottom: 16 }}>
        <div style={{ flex: "1 1 240px" }}>
          <label htmlFor="audit-search" style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#475569", marginBottom: 4 }}>
            Search Action / Admin / Entity
          </label>
          <input
            id="audit-search"
            value={q}
            onChange={(e) => {
              setPage(1);
              setQ(e.target.value);
            }}
            placeholder="Search audit history..."
            style={{ width: "100%", boxSizing: "border-box", padding: "8px 12px", borderRadius: 8, border: "1px solid #CBD5E1", fontSize: 13 }}
          />
        </div>
        <CustomSelect
          id="audit-entity-filter"
          label="Resource Type"
          value={entityType}
          options={[
            { value: "ALL", label: "All Resources" },
            { value: "Organization", label: "Organization" },
            { value: "Campaign", label: "Campaign" },
            { value: "SuperAdminSession", label: "SuperAdminSession" },
            { value: "TestEnvironment", label: "TestEnvironment" },
            { value: "PlatformSettings", label: "PlatformSettings" },
          ]}
          onChange={(v) => {
            setPage(1);
            setEntityType(v);
          }}
        />
      </div>

      {error ? <SectionErrorBanner error={error} onRetry={() => void load()} /> : null}
      {loading && !hasLoaded ? <SectionLoadingBanner label="Loading audit logs..." /> : null}

      <section style={{ background: "#fff", border: "1px solid #E2E8F0", borderRadius: 12, padding: 18 }}>
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead>
              <tr style={{ textAlign: "left", borderBottom: "1px solid #E2E8F0", color: "#64748B", fontSize: 12 }}>
                <th style={{ padding: "8px" }}>Timestamp (UTC)</th>
                <th style={{ padding: "8px" }}>Admin</th>
                <th style={{ padding: "8px" }}>Action</th>
                <th style={{ padding: "8px" }}>Resource</th>
                <th style={{ padding: "8px" }}>Details</th>
              </tr>
            </thead>
            <tbody>
              {safeItems.map((item) => (
                <tr key={item.id} style={{ borderBottom: "1px solid #F1F5F9" }}>
                  <td style={{ padding: "10px 8px", whiteSpace: "nowrap", color: "#475569" }}>
                    {new Date(item.createdAt).toISOString().replace("T", " ").slice(0, 19)}
                  </td>
                  <td style={{ padding: "10px 8px" }}>{item.adminEmail ?? item.adminUserId ?? "—"}</td>
                  <td style={{ padding: "10px 8px", fontWeight: 600 }}>{item.action}</td>
                  <td style={{ padding: "10px 8px" }}>
                    {item.entityType}: {item.entityId}
                  </td>
                  <td style={{ padding: "10px 8px", fontSize: 12, color: "#475569", maxWidth: 320, overflow: "hidden", textOverflow: "ellipsis" }}>
                    {item.metadata ? JSON.stringify(item.metadata) : "—"}
                  </td>
                </tr>
              ))}
              {hasLoaded && safeItems.length === 0 ? (
                <tr>
                  <td colSpan={5} style={{ padding: 20, textAlign: "center", color: "#64748B" }}>
                    No audit records match your filter.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 14 }}>
          <span style={{ fontSize: 12.5, color: "#64748B" }}>
            Page {page} of {totalPages}
          </span>
          <div style={{ display: "flex", gap: 8 }}>
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              style={{ padding: "6px 12px", borderRadius: 6, border: "1px solid #CBD5E1", background: "#fff", cursor: page <= 1 ? "not-allowed" : "pointer" }}
            >
              Prev
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              style={{ padding: "6px 12px", borderRadius: 6, border: "1px solid #CBD5E1", background: "#fff", cursor: page >= totalPages ? "not-allowed" : "pointer" }}
            >
              Next
            </button>
          </div>
        </div>
      </section>
    </SuperAdminShell>
  );
}
