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
import {
  classifySuperAdminError,
  createLatestRequestGuard,
  fetchSuperAdminJson,
  isAbortError,
  normalizeNotificationsList,
  type NotificationRow,
} from "@/lib/super-admin-api";

export default function SuperAdminNotificationsPage() {
  const { status: authStatus, handleAuthExpired } = useSuperAdminAuth();
  const [items, setItems] = useState<NotificationRow[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<SectionErrorState | null>(null);
  const requestGuardRef = useRef(createLatestRequestGuard());

  const load = useCallback(async () => {
    const { signal, isLatest } = requestGuardRef.current.next();
    setLoading(true);
    setError(null);
    try {
      const data = await fetchSuperAdminJson(
        "/api/v1/super-admin/notifications",
        normalizeNotificationsList,
        { signal, onAuthExpired: handleAuthExpired }
      );
      if (!isLatest()) return;
      setItems(data.items);
      setUnreadCount(data.unreadCount);
      setHasLoaded(true);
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

  async function markRead(id: string) {
    try {
      const res = await fetch("/api/v1/super-admin/notifications", {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      if (res.status === 401) {
        handleAuthExpired();
        return;
      }
      if (!res.ok) throw new Error("Failed to mark read");
      notify.success(id === "ALL" ? "All notifications marked read." : "Notification marked read.");
      await load();
    } catch {
      notify.error("Could not update notification.");
    }
  }

  const safeItems = Array.isArray(items) ? items : [];

  return (
    <SuperAdminShell
      title="Platform Notifications"
      subtitle={`Administrative alerts, demo environment events, and billing/service notices (${unreadCount} unread).`}
    >
      {error ? <SectionErrorBanner error={error} onRetry={() => void load()} /> : null}
      {loading && !hasLoaded ? <SectionLoadingBanner label="Loading notifications..." /> : null}

      <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 14 }}>
        <button
          type="button"
          onClick={() => markRead("ALL")}
          style={{ height: 36, padding: "0 14px", borderRadius: 8, border: "1px solid #D6D6D6", background: "#FFFFFF", color: "#111113", fontSize: 13, fontWeight: 600, cursor: "pointer" }}
        >
          Mark All Read
        </button>
      </div>

      <section style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {safeItems.map((n) => (
          <div
            key={n.id}
            style={{
              background: "#FFFFFF",
              border: n.isRead ? "1px solid #E6E6E6" : "1px solid #721C2A",
              borderRadius: 12,
              padding: 16,
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              gap: 12,
            }}
          >
            <div>
              <div style={{ fontSize: 12, fontWeight: 700, color: "#721C2A" }}>
                {n.category} · {n.severity} {n.isRead ? "" : "· UNREAD"}
              </div>
              <div style={{ fontSize: 15, fontWeight: 600, marginTop: 4 }}>{n.title}</div>
              <div style={{ fontSize: 13.5, color: "#4A4A4A", marginTop: 2 }}>{n.message}</div>
            </div>
            {!n.isRead ? (
              <button
                type="button"
                onClick={() => markRead(n.id)}
                style={{ height: 34, padding: "0 12px", borderRadius: 8, border: "1px solid #D6D6D6", background: "#FFFFFF", fontSize: 12.5, fontWeight: 600, cursor: "pointer" }}
              >
                Mark Read
              </button>
            ) : null}
          </div>
        ))}
        {hasLoaded && safeItems.length === 0 ? (
          <div style={{ background: "#FFFFFF", border: "1px solid #E6E6E6", borderRadius: 12, padding: 24, textAlign: "center", color: "#6B6B6B" }}>
            No platform notifications yet.
          </div>
        ) : null}
      </section>
    </SuperAdminShell>
  );
}
