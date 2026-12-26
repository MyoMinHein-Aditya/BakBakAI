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
import {
  classifySuperAdminError,
  createLatestRequestGuard,
  fetchSuperAdminJson,
  isAbortError,
  normalizeProviderCostDashboard,
  type CostDashboard,
} from "@/lib/super-admin-api";

type CallCostRow = CostDashboard["callCosts"][number];

export default function SuperAdminProviderCostsPage() {
  const { status: authStatus, handleAuthExpired } = useSuperAdminAuth();
  const [data, setData] = useState<CostDashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<SectionErrorState | null>(null);
  const [provider, setProvider] = useState("sarvam");
  const [service, setService] = useState("tts");
  const [unit, setUnit] = useState("PER_1K_CHARS");
  const [ratePaise, setRatePaise] = useState("200");
  const [gstPercent, setGstPercent] = useState("18");
  const [source, setSource] = useState("");
  const [isVerified, setIsVerified] = useState("true");
  const [saving, setSaving] = useState(false);

  const [reconcileTarget, setReconcileTarget] = useState<CallCostRow | null>(null);
  const [reconciledPaise, setReconciledPaise] = useState("");
  const requestGuardRef = useRef(createLatestRequestGuard());

  const load = useCallback(async () => {
    const { signal, isLatest } = requestGuardRef.current.next();
    setLoading(true);
    setError(null);
    try {
      const next = await fetchSuperAdminJson(
        "/api/v1/super-admin/provider-costs",
        normalizeProviderCostDashboard,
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

  async function handleSaveRate(e: React.FormEvent) {
    e.preventDefault();
    if (!source.trim()) {
      notify.warn("Rate source documentation is required.");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/v1/super-admin/provider-costs", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider,
          service,
          unit,
          ratePaise: Number(ratePaise),
          gstPercent: Number(gstPercent),
          source: source.trim(),
          effectiveFrom: new Date().toISOString(),
          isVerified: isVerified === "true",
        }),
      });
      if (res.status === 401) {
        handleAuthExpired();
        return;
      }
      const json = (await res.json()) as { ok: boolean; error?: { message: string } };
      if (!res.ok || !json.ok) throw new Error(json.error?.message || "Failed to save rate card");
      notify.success("Versioned provider rate card saved.");
      setSource("");
      await load();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Failed to save rate card");
    } finally {
      setSaving(false);
    }
  }

  async function confirmReconcile() {
    if (!reconcileTarget) return;
    try {
      const res = await fetch("/api/v1/super-admin/provider-costs", {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          callAttemptId: reconcileTarget.callAttemptId,
          reconciledProviderCostPaise: Number(reconciledPaise || 0),
          rateNote: "Reconciled from provider invoice",
        }),
      });
      if (res.status === 401) {
        handleAuthExpired();
        return;
      }
      if (!res.ok) throw new Error("Reconciliation failed");
      notify.success("Call cost reconciled against actual provider charge.");
      setReconcileTarget(null);
      await load();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Reconciliation failed");
    }
  }

  const callCosts = Array.isArray(data?.callCosts) ? data.callCosts : [];

  return (
    <SuperAdminShell
      title="Provider Cost Management"
      subtitle="Versioned Sarvam & Exotel rate cards, estimated vs reconciled provider expenditure, customer charges, and gross margin."
    >
      <ConfirmModal
        open={Boolean(reconcileTarget)}
        title="Reconcile Provider Call Cost"
        message={`Enter the verified reconciled provider cost (in paise) for call ${reconcileTarget?.callAttemptId ?? ""} via the rate reconciliation flow.`}
        confirmLabel="Mark Reconciled"
        onCancel={() => setReconcileTarget(null)}
        onConfirm={confirmReconcile}
      />

      {error ? <SectionErrorBanner error={error} onRetry={() => void load()} /> : null}
      {loading && !data ? <SectionLoadingBanner label="Loading provider costs..." /> : null}

      {data?.unavailableMessage ? (
        <div style={{ marginBottom: 18, padding: "12px 16px", borderRadius: 10, background: "#FFFFFF", border: "1px solid #721C2A", color: "#721C2A", fontSize: 13.5, fontWeight: 600 }}>
          {data.unavailableMessage}
        </div>
      ) : null}

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 14, marginBottom: 20 }}>
        <div style={{ background: "#fff", border: "1px solid #E6E6E6", borderRadius: 12, padding: 18 }}>
          <div style={{ fontSize: 12, color: "#6B6B6B", fontWeight: 600 }}>Production Customer Billing</div>
          <div style={{ fontSize: 24, fontWeight: 700, marginTop: 4 }}>
            ₹{((data?.summary.production.customerChargePaise ?? 0) / 100).toFixed(2)}
          </div>
        </div>
        <div style={{ background: "#fff", border: "1px solid #E6E6E6", borderRadius: 12, padding: 18 }}>
          <div style={{ fontSize: 12, color: "#6B6B6B", fontWeight: 600 }}>Production Reconciled Cost</div>
          <div style={{ fontSize: 24, fontWeight: 700, marginTop: 4 }}>
            ₹{((data?.summary.production.reconciledProviderCostPaise ?? 0) / 100).toFixed(2)}
          </div>
        </div>
        <div style={{ background: "#fff", border: "1px solid #E6E6E6", borderRadius: 12, padding: 18 }}>
          <div style={{ fontSize: 12, color: "#6B6B6B", fontWeight: 600 }}>Production Gross Margin</div>
          <div style={{ fontSize: 24, fontWeight: 700, marginTop: 4, color: "#15803D" }}>
            ₹{((data?.summary.production.grossMarginPaise ?? 0) / 100).toFixed(2)}
          </div>
        </div>
        <div style={{ background: "#fff", border: "1px solid #E6E6E6", borderRadius: 12, padding: 18 }}>
          <div style={{ fontSize: 12, color: "#6B6B6B", fontWeight: 600 }}>DEMO Simulated Billing (Isolated)</div>
          <div style={{ fontSize: 24, fontWeight: 700, marginTop: 4 }}>
            ₹{((data?.summary.demo.customerChargePaise ?? 0) / 100).toFixed(2)}
          </div>
        </div>
      </div>

      <section style={{ background: "#fff", border: "1px solid #E6E6E6", borderRadius: 12, padding: 20, marginBottom: 20 }}>
        <h2 style={{ margin: "0 0 12px", fontFamily: "'Crimson Pro', Georgia, serif", fontSize: 22, fontWeight: 600 }}>
          Add Versioned Provider Rate Card
        </h2>
        <form onSubmit={handleSaveRate} style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "flex-end" }}>
          <CustomSelect
            id="rc-provider"
            label="Provider"
            value={provider}
            options={[
              { value: "sarvam", label: "Sarvam" },
              { value: "exotel", label: "Exotel" },
            ]}
            onChange={setProvider}
          />
          <CustomSelect
            id="rc-service"
            label="Service"
            value={service}
            options={[
              { value: "stt", label: "STT" },
              { value: "llm", label: "LLM" },
              { value: "tts", label: "TTS" },
              { value: "voice", label: "Telephony Voice" },
            ]}
            onChange={setService}
          />
          <CustomSelect
            id="rc-unit"
            label="Billing Unit"
            value={unit}
            options={[
              { value: "PER_MINUTE", label: "Per Minute" },
              { value: "PER_SECOND", label: "Per Second" },
              { value: "PER_1K_TOKENS", label: "Per 1K Tokens" },
              { value: "PER_1K_CHARS", label: "Per 1K Chars" },
              { value: "PER_REQUEST", label: "Per Request" },
            ]}
            onChange={setUnit}
          />
          <div>
            <label htmlFor="rc-rate" style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#4A4A4A", marginBottom: 4 }}>
              Rate (Paise)
            </label>
            <input
              id="rc-rate"
              type="number"
              step="0.01"
              value={ratePaise}
              onChange={(e) => setRatePaise(e.target.value)}
              style={{ width: 110, padding: "8px 10px", borderRadius: 8, border: "1px solid #D6D6D6", fontSize: 13 }}
            />
          </div>
          <div>
            <label htmlFor="rc-gst" style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#4A4A4A", marginBottom: 4 }}>
              GST %
            </label>
            <input
              id="rc-gst"
              type="number"
              value={gstPercent}
              onChange={(e) => setGstPercent(e.target.value)}
              style={{ width: 80, padding: "8px 10px", borderRadius: 8, border: "1px solid #D6D6D6", fontSize: 13 }}
            />
          </div>
          <div style={{ flex: "1 1 200px" }}>
            <label htmlFor="rc-source" style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#4A4A4A", marginBottom: 4 }}>
              Rate Source / Tariff Reference
            </label>
            <input
              id="rc-source"
              value={source}
              onChange={(e) => setSource(e.target.value)}
              placeholder="e.g. Sarvam Account Tariff 2026-12"
              style={{ width: "100%", boxSizing: "border-box", padding: "8px 10px", borderRadius: 8, border: "1px solid #D6D6D6", fontSize: 13 }}
            />
          </div>
          <CustomSelect
            id="rc-verified"
            label="Verified"
            value={isVerified}
            options={[
              { value: "true", label: "Verified Tariff" },
              { value: "false", label: "Unverified Estimate" },
            ]}
            onChange={setIsVerified}
          />
          <button
            type="submit"
            disabled={saving}
            style={{ height: 38, padding: "0 16px", borderRadius: 8, border: "none", background: "#721C2A", color: "#fff", fontWeight: 600, fontSize: 13, cursor: "pointer" }}
          >
            {saving ? "Saving..." : "Save Rate Version"}
          </button>
        </form>
      </section>

      <section style={{ background: "#fff", border: "1px solid #E6E6E6", borderRadius: 12, padding: 20, marginBottom: 20 }}>
        <h2 style={{ margin: "0 0 12px", fontFamily: "'Crimson Pro', Georgia, serif", fontSize: 22, fontWeight: 600 }}>
          Per-Call Cost Breakdown
        </h2>
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12.5 }}>
            <thead>
              <tr style={{ textAlign: "left", borderBottom: "1px solid #E6E6E6", color: "#6B6B6B" }}>
                <th style={{ padding: "8px" }}>Call ID</th>
                <th style={{ padding: "8px" }}>Org</th>
                <th style={{ padding: "8px" }}>Dur</th>
                <th style={{ padding: "8px" }}>Est. Cost</th>
                <th style={{ padding: "8px" }}>Reconciled</th>
                <th style={{ padding: "8px" }}>Customer</th>
                <th style={{ padding: "8px" }}>Margin</th>
                <th style={{ padding: "8px" }}>Status</th>
                <th style={{ padding: "8px" }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {callCosts.map((row) => (
                <tr key={row.id} style={{ borderBottom: "1px solid #F2F2F2" }}>
                  <td style={{ padding: "8px", fontFamily: "monospace" }}>
                    {(row.callAttemptId ?? "").slice(0, 10)}… {row.isDemo ? <strong style={{ color: "#721C2A" }}>[DEMO]</strong> : null}
                  </td>
                  <td style={{ padding: "8px" }}>{row.organizationName}</td>
                  <td style={{ padding: "8px" }}>{row.durationSeconds}s</td>
                  <td style={{ padding: "8px" }}>
                    {row.estimatedProviderCostPaise !== null ? `₹${(row.estimatedProviderCostPaise / 100).toFixed(2)}` : "Unavailable"}
                  </td>
                  <td style={{ padding: "8px" }}>
                    {row.reconciledProviderCostPaise !== null ? `₹${(row.reconciledProviderCostPaise / 100).toFixed(2)}` : "—"}
                  </td>
                  <td style={{ padding: "8px" }}>₹{(row.customerChargePaise / 100).toFixed(2)}</td>
                  <td style={{ padding: "8px" }}>
                    {row.grossMarginPaise !== null ? `₹${(row.grossMarginPaise / 100).toFixed(2)}` : "—"}
                  </td>
                  <td style={{ padding: "8px", fontWeight: 600 }}>{row.reconciliationStatus}</td>
                  <td style={{ padding: "8px" }}>
                    <button
                      type="button"
                      onClick={() => {
                        setReconciledPaise(String(row.estimatedProviderCostPaise ?? 0));
                        setReconcileTarget(row);
                      }}
                      style={{ padding: "4px 8px", borderRadius: 6, border: "1px solid #D6D6D6", background: "#fff", fontSize: 11.5, cursor: "pointer" }}
                    >
                      Reconcile
                    </button>
                  </td>
                </tr>
              ))}
              {data && callCosts.length === 0 ? (
                <tr>
                  <td colSpan={9} style={{ padding: 16, textAlign: "center", color: "#6B6B6B" }}>
                    No call cost records yet. Seed the Demo Environment or run a controlled test.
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
