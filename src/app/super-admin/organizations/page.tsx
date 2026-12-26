"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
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
  normalizeOrganizationsList,
  type OrganizationItem,
} from "@/lib/super-admin-api";

export default function SuperAdminOrganizationsPage() {
  const router = useRouter();
  const { status: authStatus, handleAuthExpired } = useSuperAdminAuth();
  const [items, setItems] = useState<OrganizationItem[]>([]);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<SectionErrorState | null>(null);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("ALL");
  const [billingStatus, setBillingStatus] = useState("ALL");
  const [sortBy, setSortBy] = useState("createdAt");
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [newName, setNewName] = useState("");
  const [newOwnerEmail, setNewOwnerEmail] = useState("");
  const [creating, setCreating] = useState(false);
  const [confirmAction, setConfirmAction] = useState<{
    org: OrganizationItem;
    type: "SUSPEND" | "REACTIVATE" | "PAUSE_SERVICE" | "RESUME_SERVICE" | "DELETE";
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const requestGuardRef = useRef(createLatestRequestGuard());

  const load = useCallback(async () => {
    const { signal, isLatest } = requestGuardRef.current.next();
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({
      page: String(page),
      pageSize: "10",
      sortBy,
      sortDir: sortBy === "name" ? "asc" : "desc",
    });
    if (q.trim()) params.set("q", q.trim());
    if (status !== "ALL") params.set("status", status);
    if (billingStatus !== "ALL") params.set("billingStatus", billingStatus);
    try {
      const data = await fetchSuperAdminJson(
        `/api/v1/super-admin/organizations?${params.toString()}`,
        normalizeOrganizationsList,
        { signal, onAuthExpired: handleAuthExpired }
      );
      if (!isLatest()) return;
      setItems(data.items);
      setTotalPages(data.pagination.totalPages);
      setTotal(data.pagination.total);
      setHasLoaded(true);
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
  }, [page, q, status, billingStatus, sortBy, handleAuthExpired]);

  useEffect(() => {
    if (authStatus !== "authenticated") return;
    void load();
    const guard = requestGuardRef.current;
    return () => guard.abort();
  }, [authStatus, load]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!newName.trim() || !newOwnerEmail.trim()) {
      notify.warn("Organization name and owner email are required.");
      return;
    }
    setCreating(true);
    try {
      const res = await fetch("/api/v1/super-admin/organizations", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: newName.trim(), ownerEmail: newOwnerEmail.trim() }),
      });
      if (res.status === 401) {
        handleAuthExpired();
        return;
      }
      const json = (await res.json()) as { ok: boolean; error?: { message: string } };
      if (!res.ok || !json.ok) {
        throw new Error(json.error?.message || "Failed to create organization");
      }
      notify.success("Organization created.");
      setNewName("");
      setNewOwnerEmail("");
      await load();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Failed to create organization");
    } finally {
      setCreating(false);
    }
  }

  async function accessWorkspace(org: OrganizationItem) {
    try {
      const res = await fetch(
        `/api/v1/super-admin/organizations/${encodeURIComponent(org.id)}/workspace-access`,
        { method: "POST", credentials: "same-origin" }
      );
      if (res.status === 401) {
        handleAuthExpired();
        return;
      }
      const json = (await res.json()) as {
        ok: boolean;
        data?: { organizationId: string; organizationName: string };
        error?: { message: string };
      };
      if (!res.ok || !json.ok || !json.data) {
        throw new Error(json.error?.message || "Workspace access failed");
      }
      window.sessionStorage.setItem(
        "bakbak_sa_workspace",
        JSON.stringify({
          organizationId: json.data.organizationId,
          organizationName: json.data.organizationName,
        })
      );
      notify.info(`Opened administrative workspace for ${json.data.organizationName}`);
      router.push(`/super-admin/organizations/${encodeURIComponent(org.id)}`);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Workspace access failed");
    }
  }

  async function executeConfirm() {
    if (!confirmAction) return;
    setBusy(true);
    try {
      const { org, type } = confirmAction;
      if (type === "DELETE") {
        const res = await fetch(`/api/v1/super-admin/organizations/${encodeURIComponent(org.id)}`, {
          method: "DELETE",
          credentials: "same-origin",
        });
        if (res.status === 401) {
          handleAuthExpired();
          return;
        }
        if (!res.ok) throw new Error("Failed to soft-delete organization");
        notify.success(`Organization "${org.name}" deactivated & archived.`);
      } else {
        const payload =
          type === "SUSPEND"
            ? { status: "SUSPENDED" }
            : type === "REACTIVATE"
              ? { status: "ACTIVE" }
              : type === "PAUSE_SERVICE"
                ? { serviceEnabled: false }
                : { serviceEnabled: true };
        const res = await fetch(`/api/v1/super-admin/organizations/${encodeURIComponent(org.id)}`, {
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
        notify.success(`Updated "${org.name}".`);
      }
      setConfirmAction(null);
      await load();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Action failed");
    } finally {
      setBusy(false);
    }
  }

  const safeItems = Array.isArray(items) ? items : [];

  return (
    <SuperAdminShell
      title="Organizations"
      subtitle="Manage client workspaces, service permissions, billing status, and audited administrative access."
    >
      <ConfirmModal
        open={Boolean(confirmAction)}
        title={
          confirmAction?.type === "DELETE"
            ? "Archive Organization?"
            : `Confirm ${confirmAction?.type.replace("_", " ").toLowerCase() ?? "action"}`
        }
        message={
          confirmAction?.type === "DELETE"
            ? `Are you sure you want to deactivate and soft-delete "${confirmAction.org.name}"? Historical call and billing records will be preserved for audit retention.`
            : `Proceed with ${confirmAction?.type.replace("_", " ").toLowerCase()} for "${confirmAction?.org.name}"?`
        }
        confirmLabel={confirmAction?.type === "DELETE" ? "Deactivate & Archive" : "Confirm"}
        destructive={confirmAction?.type === "DELETE" || confirmAction?.type === "SUSPEND"}
        busy={busy}
        onCancel={() => setConfirmAction(null)}
        onConfirm={executeConfirm}
      />

      <section style={{ background: "#fff", border: "1px solid #E2E8F0", borderRadius: 12, padding: 18, marginBottom: 20 }}>
        <h2 style={{ margin: "0 0 12px", fontSize: 16, fontWeight: 700 }}>Create Organization</h2>
        <form onSubmit={handleCreate} style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          <input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Organization name"
            style={{ flex: "1 1 200px", padding: "9px 12px", borderRadius: 8, border: "1px solid #CBD5E1", fontSize: 13.5 }}
          />
          <input
            type="email"
            value={newOwnerEmail}
            onChange={(e) => setNewOwnerEmail(e.target.value)}
            placeholder="Owner registered email"
            style={{ flex: "1 1 220px", padding: "9px 12px", borderRadius: 8, border: "1px solid #CBD5E1", fontSize: 13.5 }}
          />
          <button
            type="submit"
            disabled={creating}
            style={{ padding: "9px 16px", borderRadius: 8, border: "none", background: "#721C2A", color: "#fff", fontWeight: 600, fontSize: 13.5, cursor: "pointer" }}
          >
            {creating ? "Creating..." : "Create Organization"}
          </button>
        </form>
      </section>

      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "flex-end", marginBottom: 16 }}>
        <div style={{ flex: "1 1 220px" }}>
          <label htmlFor="org-search" style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#475569", marginBottom: 4 }}>
            Search
          </label>
          <input
            id="org-search"
            value={q}
            onChange={(e) => {
              setPage(1);
              setQ(e.target.value);
            }}
            placeholder="Name, ID, or owner email..."
            style={{ width: "100%", boxSizing: "border-box", padding: "8px 12px", borderRadius: 8, border: "1px solid #CBD5E1", fontSize: 13.5 }}
          />
        </div>
        <CustomSelect
          id="org-status-filter"
          label="Account Status"
          value={status}
          options={[
            { value: "ALL", label: "All Statuses" },
            { value: "ACTIVE", label: "Active" },
            { value: "INACTIVE", label: "Inactive" },
            { value: "SUSPENDED", label: "Suspended" },
          ]}
          onChange={(v) => {
            setPage(1);
            setStatus(v);
          }}
        />
        <CustomSelect
          id="org-billing-filter"
          label="Billing Status"
          value={billingStatus}
          options={[
            { value: "ALL", label: "All Billing" },
            { value: "TRIAL", label: "Trial" },
            { value: "PAID", label: "Paid" },
            { value: "PENDING", label: "Pending" },
            { value: "PAUSED", label: "Paused" },
          ]}
          onChange={(v) => {
            setPage(1);
            setBillingStatus(v);
          }}
        />
        <CustomSelect
          id="org-sort-by"
          label="Sort By"
          value={sortBy}
          options={[
            { value: "createdAt", label: "Newest First" },
            { value: "name", label: "Name (A-Z)" },
            { value: "lastActiveAt", label: "Recently Active" },
          ]}
          onChange={setSortBy}
        />
      </div>

      {error ? <SectionErrorBanner error={error} onRetry={() => void load()} /> : null}
      {loading && !hasLoaded ? <SectionLoadingBanner label="Loading organizations..." /> : null}

      <section style={{ background: "#fff", border: "1px solid #E2E8F0", borderRadius: 12, padding: 18 }}>
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead>
              <tr style={{ textAlign: "left", borderBottom: "1px solid #E2E8F0", color: "#64748B", fontSize: 12 }}>
                <th style={{ padding: "8px" }}>Organization</th>
                <th style={{ padding: "8px" }}>Org ID</th>
                <th style={{ padding: "8px" }}>Owner / Admin</th>
                <th style={{ padding: "8px" }}>Registered (UTC)</th>
                <th style={{ padding: "8px" }}>Events / Calls</th>
                <th style={{ padding: "8px" }}>Billing</th>
                <th style={{ padding: "8px" }}>Service</th>
                <th style={{ padding: "8px" }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {safeItems.map((org) => {
                const createdDate = new Date(org.createdAt);
                const dateLabel = Number.isNaN(createdDate.getTime())
                  ? "—"
                  : createdDate.toISOString().slice(0, 10);
                return (
                  <tr key={org.id} style={{ borderBottom: "1px solid #F1F5F9" }}>
                    <td style={{ padding: "10px 8px" }}>
                      <Link href={`/super-admin/organizations/${org.id}`} style={{ fontWeight: 600, color: "#0F172A", textDecoration: "none" }}>
                        {org.name}
                      </Link>
                      <div style={{ fontSize: 11, color: "#64748B" }}>{org.status}</div>
                    </td>
                    <td style={{ padding: "10px 8px", fontSize: 11.5, color: "#475569", fontFamily: "monospace" }}>
                      {org.id}
                    </td>
                    <td style={{ padding: "10px 8px" }}>
                      <div>{org.ownerName ?? "—"}</div>
                      <div style={{ fontSize: 11.5, color: "#64748B" }}>{org.ownerEmail ?? "—"}</div>
                    </td>
                    <td style={{ padding: "10px 8px", fontSize: 12, color: "#475569", whiteSpace: "nowrap" }}>
                      {dateLabel}
                    </td>
                    <td style={{ padding: "10px 8px" }}>
                      {org.aggregateUsage?.eventsCount ?? 0} / {org.aggregateUsage?.callsCount ?? 0}
                    </td>
                    <td style={{ padding: "10px 8px" }}>
                      <div>{org.billingStatus}</div>
                      <div style={{ fontSize: 11, color: "#64748B" }}>
                        Trial: {Number((org as { trialRemainingCredits?: number }).trialRemainingCredits ?? 5)}/
                        {Number((org as { trialTotalCredits?: number }).trialTotalCredits ?? 5)} (
                        {(org as { trialStatus?: string }).trialStatus ?? "ACTIVE"})
                      </div>
                    </td>
                    <td style={{ padding: "10px 8px", color: org.serviceEnabled ? "#15803D" : "#B91C1C", fontWeight: 600 }}>
                      {org.serviceEnabled ? "ACTIVE" : "PAUSED"}
                    </td>
                    <td style={{ padding: "10px 8px", display: "flex", gap: 6, flexWrap: "wrap" }}>
                      <button
                        type="button"
                        onClick={() => accessWorkspace(org)}
                        style={{ padding: "5px 9px", borderRadius: 6, border: "1px solid #93C5FD", background: "#EFF6FF", color: "#1D4ED8", fontSize: 11.5, fontWeight: 600, cursor: "pointer" }}
                      >
                        Access Workspace
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmAction({
                            org,
                            type: org.status === "SUSPENDED" ? "REACTIVATE" : "SUSPEND",
                          })
                        }
                        style={{ padding: "5px 9px", borderRadius: 6, border: "1px solid #CBD5E1", background: "#fff", fontSize: 11.5, cursor: "pointer" }}
                      >
                        {org.status === "SUSPENDED" ? "Reactivate" : "Suspend"}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmAction({
                            org,
                            type: org.serviceEnabled ? "PAUSE_SERVICE" : "RESUME_SERVICE",
                          })
                        }
                        style={{ padding: "5px 9px", borderRadius: 6, border: "1px solid #CBD5E1", background: "#fff", fontSize: 11.5, cursor: "pointer" }}
                      >
                        {org.serviceEnabled ? "Pause Service" : "Resume Service"}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmAction({ org, type: "DELETE" })}
                        style={{ padding: "5px 9px", borderRadius: 6, border: "1px solid #FECACA", background: "#FEF2F2", color: "#B91C1C", fontSize: 11.5, cursor: "pointer" }}
                      >
                        Delete
                      </button>
                    </td>
                  </tr>
                );
              })}
              {hasLoaded && safeItems.length === 0 ? (
                <tr>
                  <td colSpan={8} style={{ padding: 18, textAlign: "center", color: "#64748B" }}>
                    No organizations match your filters.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 14 }}>
          <span style={{ fontSize: 12.5, color: "#64748B" }}>
            Showing page {page} of {totalPages} ({total} total organizations)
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
