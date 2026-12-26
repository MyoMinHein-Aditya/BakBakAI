"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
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
import { formatIstDateTime } from "@/lib/datetime";
import {
  classifySuperAdminError,
  createLatestRequestGuard,
  fetchSuperAdminJson,
  isAbortError,
  normalizeAnalyticsData,
  normalizeBillingOverview,
  normalizeInvoicesList,
  normalizeOrganizationsList,
  normalizeProviderCostDashboard,
  type AnalyticsData,
  type BillingOverview,
  type CostDashboard,
  type InvoiceRow,
  type OrganizationItem,
} from "@/lib/super-admin-api";

export default function SuperAdminBillingPage() {
  const { status: authStatus, handleAuthExpired } = useSuperAdminAuth();
  const [tab, setTab] = useState<"billing" | "usage" | "costs">("billing");

  const [data, setData] = useState<BillingOverview | null>(null);
  const [billingLoading, setBillingLoading] = useState(false);
  const [billingError, setBillingError] = useState<SectionErrorState | null>(null);

  const [orgs, setOrgs] = useState<OrganizationItem[]>([]);
  const [orgsError, setOrgsError] = useState<SectionErrorState | null>(null);

  const [invoices, setInvoices] = useState<InvoiceRow[]>([]);
  const [invoicesLoaded, setInvoicesLoaded] = useState(false);
  const [invoicesError, setInvoicesError] = useState<SectionErrorState | null>(null);

  const [invOrgId, setInvOrgId] = useState("");
  const [invUsageRupees, setInvUsageRupees] = useState("100");
  const [paymentRefInput, setPaymentRefInput] = useState("");
  const [verifyTarget, setVerifyTarget] = useState<InvoiceRow | null>(null);
  const [pendingDecision, setPendingDecision] = useState<{ id: string; action: "approve" | "reject" } | null>(null);
  const [busy, setBusy] = useState(false);

  const [analytics, setAnalytics] = useState<AnalyticsData | null>(null);
  const [usageLoading, setUsageLoading] = useState(false);
  const [usageError, setUsageError] = useState<SectionErrorState | null>(null);

  const [costs, setCosts] = useState<CostDashboard | null>(null);
  const [costsLoading, setCostsLoading] = useState(false);
  const [costsError, setCostsError] = useState<SectionErrorState | null>(null);

  const billingGuardRef = useRef(createLatestRequestGuard());
  const orgsGuardRef = useRef(createLatestRequestGuard());
  const invoicesGuardRef = useRef(createLatestRequestGuard());
  const usageGuardRef = useRef(createLatestRequestGuard());
  const costsGuardRef = useRef(createLatestRequestGuard());

  const loadBillingOverview = useCallback(async () => {
    const { signal, isLatest } = billingGuardRef.current.next();
    setBillingLoading(true);
    setBillingError(null);
    try {
      const next = await fetchSuperAdminJson(
        "/api/v1/super-admin/billing",
        normalizeBillingOverview,
        { signal, onAuthExpired: handleAuthExpired }
      );
      if (!isLatest()) return;
      setData(next);
    } catch (err) {
      if (isAbortError(err) || !isLatest()) return;
      const classified = classifySuperAdminError(err);
      setBillingError({ kind: classified.kind, message: classified.message });
      notify.error(classified.message);
    } finally {
      if (isLatest()) setBillingLoading(false);
    }
  }, [handleAuthExpired]);

  const loadOrgsForInvoices = useCallback(async () => {
    const { signal, isLatest } = orgsGuardRef.current.next();
    setOrgsError(null);
    try {
      const next = await fetchSuperAdminJson(
        "/api/v1/super-admin/organizations?pageSize=50",
        normalizeOrganizationsList,
        { signal, onAuthExpired: handleAuthExpired }
      );
      if (!isLatest()) return;
      setOrgs(next.items);
      setInvOrgId((prev) => prev || next.items[0]?.id || "");
    } catch (err) {
      if (isAbortError(err) || !isLatest()) return;
      const classified = classifySuperAdminError(err);
      setOrgsError({ kind: classified.kind, message: classified.message });
    }
  }, [handleAuthExpired]);

  const loadInvoices = useCallback(async () => {
    const { signal, isLatest } = invoicesGuardRef.current.next();
    setInvoicesError(null);
    try {
      const next = await fetchSuperAdminJson(
        "/api/v1/super-admin/invoices",
        normalizeInvoicesList,
        { signal, onAuthExpired: handleAuthExpired }
      );
      if (!isLatest()) return;
      setInvoices(next.invoices);
      setInvoicesLoaded(true);
    } catch (err) {
      if (isAbortError(err) || !isLatest()) return;
      const classified = classifySuperAdminError(err);
      setInvoicesError({ kind: classified.kind, message: classified.message });
    }
  }, [handleAuthExpired]);

  const loadBilling = useCallback(async () => {
    await Promise.allSettled([loadBillingOverview(), loadOrgsForInvoices(), loadInvoices()]);
  }, [loadBillingOverview, loadOrgsForInvoices, loadInvoices]);

  const loadUsage = useCallback(async () => {
    const { signal, isLatest } = usageGuardRef.current.next();
    setUsageLoading(true);
    setUsageError(null);
    try {
      const next = await fetchSuperAdminJson(
        "/api/v1/super-admin/analytics",
        normalizeAnalyticsData,
        { signal, onAuthExpired: handleAuthExpired }
      );
      if (!isLatest()) return;
      setAnalytics(next);
    } catch (err) {
      if (isAbortError(err) || !isLatest()) return;
      const classified = classifySuperAdminError(err);
      setUsageError({ kind: classified.kind, message: classified.message });
      notify.error(classified.message);
    } finally {
      if (isLatest()) setUsageLoading(false);
    }
  }, [handleAuthExpired]);

  const loadCosts = useCallback(async () => {
    const { signal, isLatest } = costsGuardRef.current.next();
    setCostsLoading(true);
    setCostsError(null);
    try {
      const next = await fetchSuperAdminJson(
        "/api/v1/super-admin/provider-costs?includeDemo=false",
        normalizeProviderCostDashboard,
        { signal, onAuthExpired: handleAuthExpired }
      );
      if (!isLatest()) return;
      setCosts(next);
    } catch (err) {
      if (isAbortError(err) || !isLatest()) return;
      const classified = classifySuperAdminError(err);
      setCostsError({ kind: classified.kind, message: classified.message });
      notify.error(classified.message);
    } finally {
      if (isLatest()) setCostsLoading(false);
    }
  }, [handleAuthExpired]);

  useEffect(() => {
    if (authStatus !== "authenticated") return;
    if (tab === "billing") void loadBilling();
    if (tab === "usage") void loadUsage();
    if (tab === "costs") void loadCosts();
  }, [authStatus, tab, loadBilling, loadUsage, loadCosts]);

  useEffect(() => {
    const billingGuard = billingGuardRef.current;
    const orgsGuard = orgsGuardRef.current;
    const invoicesGuard = invoicesGuardRef.current;
    const usageGuard = usageGuardRef.current;
    const costsGuard = costsGuardRef.current;
    return () => {
      billingGuard.abort();
      orgsGuard.abort();
      invoicesGuard.abort();
      usageGuard.abort();
      costsGuard.abort();
    };
  }, []);

  async function executeDecision() {
    if (!pendingDecision) return;
    setBusy(true);
    try {
      const res = await fetch(
        `/api/v1/admin/payment-requests/${encodeURIComponent(pendingDecision.id)}/${pendingDecision.action}`,
        {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({}),
        }
      );
      if (res.status === 401) {
        handleAuthExpired();
        return;
      }
      if (!res.ok) throw new Error("Payment action failed");
      notify.success(`Payment request ${pendingDecision.action}d.`);
      setPendingDecision(null);
      await loadBilling();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Payment action failed");
    } finally {
      setBusy(false);
    }
  }

  async function generateInvoice(e: React.FormEvent) {
    e.preventDefault();
    if (!invOrgId) {
      notify.warn("Select an organization.");
      return;
    }
    const usagePaise = Math.round(Number(invUsageRupees || 0) * 100);
    setBusy(true);
    try {
      const res = await fetch("/api/v1/super-admin/invoices", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ organizationId: invOrgId, usagePaise, gstPercent: 18 }),
      });
      if (res.status === 401) {
        handleAuthExpired();
        return;
      }
      const json = (await res.json()) as { ok: boolean; error?: { message: string } };
      if (!res.ok || !json.ok) throw new Error(json.error?.message || "Failed to generate invoice");
      notify.success("Invoice generated.");
      await loadInvoices();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Failed to generate invoice");
    } finally {
      setBusy(false);
    }
  }

  async function submitVerifiedPayment() {
    if (!verifyTarget) return;
    if (!paymentRefInput.trim()) {
      notify.warn("Enter a verified payment reference.");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/v1/super-admin/invoices", {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          invoiceId: verifyTarget.id,
          verifiedPaymentRef: paymentRefInput.trim(),
        }),
      });
      if (res.status === 401) {
        handleAuthExpired();
        return;
      }
      const json = (await res.json()) as { ok: boolean; error?: { message: string } };
      if (!res.ok || !json.ok) throw new Error(json.error?.message || "Failed to verify payment");
      notify.success("Invoice marked paid with verified payment reference.");
      setVerifyTarget(null);
      setPaymentRefInput("");
      await loadInvoices();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Verification failed");
    } finally {
      setBusy(false);
    }
  }

  const users = Array.isArray(data?.users) ? data.users : [];
  const paymentRequests = Array.isArray(data?.paymentRequests) ? data.paymentRequests : [];
  const transactions = Array.isArray(data?.transactions) ? data.transactions : [];
  const safeOrgs = Array.isArray(orgs) ? orgs : [];
  const safeInvoices = Array.isArray(invoices) ? invoices : [];
  const byOrganization = Array.isArray(analytics?.byOrganization) ? analytics.byOrganization : [];
  const rateCards = Array.isArray(costs?.rateCards) ? costs.rateCards : [];
  const callCosts = Array.isArray(costs?.callCosts) ? costs.callCosts : [];

  const totalWallet = users.reduce((s, u) => s + (u.balancePaise ?? 0), 0);
  const pendingReqs = paymentRequests.filter((r) => r.status === "PENDING");

  return (
    <SuperAdminShell
      title="Usage & Billing"
      subtitle="Customer billing, invoices, transactions, organization usage, and verified provider cost reconciliation (Asia/Kolkata)."
    >
      <ConfirmModal
        open={Boolean(pendingDecision)}
        title={pendingDecision?.action === "approve" ? "Approve Top-up Request?" : "Reject Top-up Request?"}
        message="This updates the customer's wallet ledger and creates an audit log entry."
        confirmLabel={pendingDecision?.action === "approve" ? "Approve & Credit" : "Reject"}
        destructive={pendingDecision?.action === "reject"}
        busy={busy}
        onCancel={() => setPendingDecision(null)}
        onConfirm={executeDecision}
      />

      {verifyTarget ? (
        <div style={{ position: "fixed", inset: 0, background: "rgba(15,23,42,0.45)", display: "grid", placeItems: "center", zIndex: 50, padding: 16 }}>
          <div style={{ background: "#fff", borderRadius: 12, padding: 20, maxWidth: 420, width: "100%" }}>
            <h3 style={{ margin: "0 0 8px", fontSize: 16 }}>Verify Payment — {verifyTarget.invoiceNumber}</h3>
            <p style={{ margin: "0 0 12px", fontSize: 13, color: "#64748B" }}>
              Total Payable: ₹{(verifyTarget.totalPayablePaise / 100).toFixed(2)}. Enter verified bank/UTR/gateway reference.
            </p>
            <input
              value={paymentRefInput}
              onChange={(e) => setPaymentRefInput(e.target.value)}
              placeholder="e.g., UTR123456789"
              style={{ width: "100%", boxSizing: "border-box", padding: "9px 10px", borderRadius: 8, border: "1px solid #CBD5E1", marginBottom: 14 }}
            />
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button type="button" onClick={() => setVerifyTarget(null)} style={{ padding: "7px 12px", borderRadius: 6, border: "1px solid #CBD5E1", background: "#fff" }}>
                Cancel
              </button>
              <button type="button" disabled={busy} onClick={() => void submitVerifiedPayment()} style={{ padding: "7px 14px", borderRadius: 6, border: "none", background: "#721C2A", color: "#fff", fontWeight: 600 }}>
                {busy ? "Verifying..." : "Confirm Payment"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <div style={{ display: "flex", gap: 8, marginBottom: 18, borderBottom: "1px solid #E2E8F0", paddingBottom: 10 }}>
        {[
          { id: "billing" as const, label: "Customer Billing & Invoices" },
          { id: "usage" as const, label: "Organization Usage" },
          { id: "costs" as const, label: "Provider Costs & Rate Cards" },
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

      {tab === "billing" ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          {billingError ? (
            <SectionErrorBanner
              title="Billing Overview"
              error={billingError}
              onRetry={() => void loadBillingOverview()}
            />
          ) : null}
          {billingLoading && !data ? <SectionLoadingBanner label="Loading billing overview..." /> : null}

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 12 }}>
            <div style={{ background: "#fff", border: "1px solid #E2E8F0", borderRadius: 10, padding: 14 }}>
              <div style={{ fontSize: 12, color: "#64748B", fontWeight: 600 }}>Total Customer Wallet Balance</div>
              <div style={{ fontSize: 22, fontWeight: 700, marginTop: 4 }}>₹{(totalWallet / 100).toFixed(2)}</div>
            </div>
            <div style={{ background: "#fff", border: "1px solid #E2E8F0", borderRadius: 10, padding: 14 }}>
              <div style={{ fontSize: 12, color: "#64748B", fontWeight: 600 }}>Pending Top-up Requests</div>
              <div style={{ fontSize: 22, fontWeight: 700, marginTop: 4 }}>{pendingReqs.length}</div>
            </div>
            <div style={{ background: "#fff", border: "1px solid #E2E8F0", borderRadius: 10, padding: 14 }}>
              <div style={{ fontSize: 12, color: "#64748B", fontWeight: 600 }}>Customer Selling Rate</div>
              <div style={{ fontSize: 22, fontWeight: 700, marginTop: 4 }}>₹{((data?.callPricePaise ?? 600) / 100).toFixed(2)}/min</div>
            </div>
          </div>

          <section style={{ background: "#fff", border: "1px solid #E2E8F0", borderRadius: 10, padding: 18 }}>
            <h2 style={{ margin: "0 0 12px", fontSize: 15, fontWeight: 700 }}>Generate Organization Invoice</h2>
            {orgsError ? (
              <SectionErrorBanner
                title="Organizations List"
                error={orgsError}
                onRetry={() => void loadOrgsForInvoices()}
              />
            ) : null}
            <form onSubmit={generateInvoice} style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-end" }}>
              <div style={{ minWidth: 240, flex: 1 }}>
                <CustomSelect
                  id="inv-org"
                  label="Organization"
                  value={invOrgId}
                  options={safeOrgs.map((o) => ({ value: o.id, label: o.name }))}
                  onChange={setInvOrgId}
                />
              </div>
              <div>
                <label style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#475569", marginBottom: 4 }}>Usage Amount (₹)</label>
                <input
                  type="number"
                  min={0}
                  value={invUsageRupees}
                  onChange={(e) => setInvUsageRupees(e.target.value)}
                  style={{ padding: "8px 10px", borderRadius: 8, border: "1px solid #CBD5E1", width: 140 }}
                />
              </div>
              <button type="submit" disabled={busy} style={{ padding: "9px 16px", borderRadius: 8, border: "none", background: "#721C2A", color: "#fff", fontWeight: 600, cursor: "pointer" }}>
                Create Invoice
              </button>
            </form>
          </section>

          <section style={{ background: "#fff", border: "1px solid #E2E8F0", borderRadius: 10, padding: 18 }}>
            <h2 style={{ margin: "0 0 10px", fontSize: 15, fontWeight: 700 }}>Invoices</h2>
            {invoicesError ? (
              <SectionErrorBanner
                title="Invoices"
                error={invoicesError}
                onRetry={() => void loadInvoices()}
              />
            ) : null}
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12.5 }}>
              <thead>
                <tr style={{ textAlign: "left", borderBottom: "1px solid #E2E8F0", color: "#64748B" }}>
                  <th style={{ padding: "8px" }}>Invoice #</th>
                  <th style={{ padding: "8px" }}>Organization</th>
                  <th style={{ padding: "8px" }}>Payable (incl. GST)</th>
                  <th style={{ padding: "8px" }}>Status</th>
                  <th style={{ padding: "8px" }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {safeInvoices.map((inv) => (
                  <tr key={inv.id} style={{ borderBottom: "1px solid #F1F5F9" }}>
                    <td style={{ padding: "8px", fontWeight: 600 }}>{inv.invoiceNumber}</td>
                    <td style={{ padding: "8px" }}>{inv.organizationName}</td>
                    <td style={{ padding: "8px" }}>₹{(inv.totalPayablePaise / 100).toFixed(2)}</td>
                    <td style={{ padding: "8px", fontWeight: 600 }}>{inv.status}</td>
                    <td style={{ padding: "8px" }}>
                      {inv.status !== "PAID" ? (
                        <button
                          type="button"
                          onClick={() => setVerifyTarget(inv)}
                          style={{ padding: "4px 10px", borderRadius: 6, border: "1px solid #CBD5E1", background: "#fff", fontSize: 12, cursor: "pointer" }}
                        >
                          Verify Payment
                        </button>
                      ) : (
                        <span style={{ color: "#065F46", fontSize: 12 }}>Ref: {inv.verifiedPaymentRef}</span>
                      )}
                    </td>
                  </tr>
                ))}
                {invoicesLoaded && safeInvoices.length === 0 ? (
                  <tr>
                    <td colSpan={5} style={{ padding: 12, textAlign: "center", color: "#64748B" }}>No invoices generated yet.</td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </section>

          <section style={{ background: "#fff", border: "1px solid #E2E8F0", borderRadius: 10, padding: 18 }}>
            <h2 style={{ margin: "0 0 10px", fontSize: 15, fontWeight: 700 }}>Recent Wallet Transactions</h2>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12.5 }}>
              <thead>
                <tr style={{ textAlign: "left", borderBottom: "1px solid #E2E8F0", color: "#64748B" }}>
                  <th style={{ padding: "8px" }}>Time (IST)</th>
                  <th style={{ padding: "8px" }}>User</th>
                  <th style={{ padding: "8px" }}>Type</th>
                  <th style={{ padding: "8px" }}>Amount</th>
                  <th style={{ padding: "8px" }}>Note</th>
                </tr>
              </thead>
              <tbody>
                {transactions.map((tx) => (
                  <tr key={tx.id} style={{ borderBottom: "1px solid #F1F5F9" }}>
                    <td style={{ padding: "8px" }}>{formatIstDateTime(tx.createdAt)}</td>
                    <td style={{ padding: "8px" }}>{tx.userEmail ?? "—"}</td>
                    <td style={{ padding: "8px", fontWeight: 600 }}>{tx.type}</td>
                    <td style={{ padding: "8px" }}>₹{(tx.amountPaise / 100).toFixed(2)}</td>
                    <td style={{ padding: "8px", color: "#64748B" }}>{tx.description ?? "—"}</td>
                  </tr>
                ))}
                {data && transactions.length === 0 ? (
                  <tr>
                    <td colSpan={5} style={{ padding: 12, textAlign: "center", color: "#64748B" }}>No wallet transactions recorded.</td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </section>
        </div>
      ) : null}

      {tab === "usage" ? (
        <section style={{ background: "#fff", border: "1px solid #E2E8F0", borderRadius: 10, padding: 18 }}>
          <h2 style={{ margin: "0 0 12px", fontSize: 15, fontWeight: 700 }}>Organization-Wise Platform Usage (Last 30 Days)</h2>
          {usageError ? <SectionErrorBanner error={usageError} onRetry={() => void loadUsage()} /> : null}
          {usageLoading && !analytics ? <SectionLoadingBanner label="Loading organization usage..." /> : null}
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead>
              <tr style={{ textAlign: "left", borderBottom: "1px solid #E2E8F0", color: "#64748B" }}>
                <th style={{ padding: "8px" }}>Organization</th>
                <th style={{ padding: "8px" }}>Calls</th>
                <th style={{ padding: "8px" }}>Completed</th>
                <th style={{ padding: "8px" }}>Failed</th>
                <th style={{ padding: "8px" }}>Duration</th>
                <th style={{ padding: "8px" }}>Billed</th>
              </tr>
            </thead>
            <tbody>
              {byOrganization.map((o) => (
                <tr key={o.organizationId} style={{ borderBottom: "1px solid #F1F5F9" }}>
                  <td style={{ padding: "8px", fontWeight: 600 }}>{o.organizationName}</td>
                  <td style={{ padding: "8px" }}>{o.calls}</td>
                  <td style={{ padding: "8px" }}>{o.completed}</td>
                  <td style={{ padding: "8px" }}>{o.failed}</td>
                  <td style={{ padding: "8px" }}>{Math.round(o.durationSeconds / 60)} min ({o.durationSeconds}s)</td>
                  <td style={{ padding: "8px" }}>₹{(o.billedPaise / 100).toFixed(2)}</td>
                </tr>
              ))}
              {analytics && byOrganization.length === 0 ? (
                <tr>
                  <td colSpan={6} style={{ padding: 12, textAlign: "center", color: "#64748B" }}>No usage records in this period.</td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </section>
      ) : null}

      {tab === "costs" ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          {costsError ? <SectionErrorBanner error={costsError} onRetry={() => void loadCosts()} /> : null}
          {costsLoading && !costs ? <SectionLoadingBanner label="Loading provider costs..." /> : null}
          {costs?.unavailableMessage ? (
            <div style={{ padding: 12, borderRadius: 8, background: "#FFFBEB", border: "1px solid #FDE68A", color: "#92400E", fontSize: 13 }}>
              {costs.unavailableMessage}
            </div>
          ) : null}
          <section style={{ background: "#fff", border: "1px solid #E2E8F0", borderRadius: 10, padding: 18 }}>
            <h2 style={{ margin: "0 0 10px", fontSize: 15, fontWeight: 700 }}>Configured Provider Rate Cards</h2>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12.5 }}>
              <thead>
                <tr style={{ textAlign: "left", borderBottom: "1px solid #E2E8F0", color: "#64748B" }}>
                  <th style={{ padding: "8px" }}>Provider / Service</th>
                  <th style={{ padding: "8px" }}>Unit</th>
                  <th style={{ padding: "8px" }}>Rate</th>
                  <th style={{ padding: "8px" }}>Verified</th>
                  <th style={{ padding: "8px" }}>Source</th>
                  <th style={{ padding: "8px" }}>Effective From (IST)</th>
                </tr>
              </thead>
              <tbody>
                {rateCards.map((r) => (
                  <tr key={r.id} style={{ borderBottom: "1px solid #F1F5F9" }}>
                    <td style={{ padding: "8px", fontWeight: 600 }}>{r.provider} · {r.service}</td>
                    <td style={{ padding: "8px" }}>{r.unit}</td>
                    <td style={{ padding: "8px" }}>₹{(r.ratePaise / 100).toFixed(2)} (+{r.gstPercent}% GST)</td>
                    <td style={{ padding: "8px" }}>{r.isVerified ? "Verified" : "Unverified"}</td>
                    <td style={{ padding: "8px", color: "#64748B" }}>{r.source}</td>
                    <td style={{ padding: "8px" }}>{formatIstDateTime(r.effectiveFrom)}</td>
                  </tr>
                ))}
                {costs && rateCards.length === 0 ? (
                  <tr>
                    <td colSpan={6} style={{ padding: 12, textAlign: "center", color: "#64748B" }}>No provider rate cards configured.</td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </section>

          <section style={{ background: "#fff", border: "1px solid #E2E8F0", borderRadius: 10, padding: 18 }}>
            <h2 style={{ margin: "0 0 10px", fontSize: 15, fontWeight: 700 }}>Per-Call Provider Cost vs Customer Charge</h2>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12.5 }}>
              <thead>
                <tr style={{ textAlign: "left", borderBottom: "1px solid #E2E8F0", color: "#64748B" }}>
                  <th style={{ padding: "8px" }}>Organization</th>
                  <th style={{ padding: "8px" }}>Duration</th>
                  <th style={{ padding: "8px" }}>Estimated Provider Cost</th>
                  <th style={{ padding: "8px" }}>Reconciled Cost</th>
                  <th style={{ padding: "8px" }}>Customer Charge</th>
                  <th style={{ padding: "8px" }}>Status</th>
                </tr>
              </thead>
              <tbody>
                {callCosts.map((c) => (
                  <tr key={c.id} style={{ borderBottom: "1px solid #F1F5F9" }}>
                    <td style={{ padding: "8px", fontWeight: 600 }}>{c.organizationName}</td>
                    <td style={{ padding: "8px" }}>{c.durationSeconds}s</td>
                    <td style={{ padding: "8px" }}>
                      {c.estimatedProviderCostPaise !== null ? `₹${(c.estimatedProviderCostPaise / 100).toFixed(2)}` : "Unavailable"}
                    </td>
                    <td style={{ padding: "8px" }}>
                      {c.reconciledProviderCostPaise !== null ? `₹${(c.reconciledProviderCostPaise / 100).toFixed(2)}` : "Pending"}
                    </td>
                    <td style={{ padding: "8px" }}>₹{(c.customerChargePaise / 100).toFixed(2)}</td>
                    <td style={{ padding: "8px" }}>{c.reconciliationStatus}</td>
                  </tr>
                ))}
                {costs && callCosts.length === 0 ? (
                  <tr>
                    <td colSpan={6} style={{ padding: 12, textAlign: "center", color: "#64748B" }}>No production call cost records available.</td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </section>
        </div>
      ) : null}
    </SuperAdminShell>
  );
}
