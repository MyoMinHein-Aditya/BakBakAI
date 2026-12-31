"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Script from "next/script";
import { SuperAdminShell } from "@/components/super-admin/SuperAdminShell";
import { VirtualPhone } from "@/components/web-call/VirtualPhone";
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
  normalizeTestEnvData,
  type TestEnvData,
} from "@/lib/super-admin-api";

interface TestGuest {
  id: string;
  name: string | null;
  phoneE164: string;
  preferredLanguage: string | null;
  isEligible: boolean;
  rsvp: {
    status: string;
    headcount: number | null;
    notes: string | null;
  } | null;
}

interface TestEvent {
  id: string;
  title: string;
  eventType: string | null;
  description: string | null;
  organizerName: string | null;
  startsAt: string;
  venue: string | null;
  venueAddress: string | null;
  eventTheme: string | null;
  dressCode: string | null;
  additionalEventDetails: string | null;
  agentGender: string | null;
  languageCode: string | null;
  defaultVoiceProfile: {
    id: string;
    speakerId: string;
    name: string;
    gender: string | null;
    languageCode: string;
  } | null;
  guests: TestGuest[];
  _count: { guests: number; campaigns: number; rsvps: number };
}

function toDatetimeLocalValue(iso: string | undefined): string {
  if (!iso) {
    const tomorrow = new Date(Date.now() + 86_400_000);
    tomorrow.setMinutes(0, 0, 0);
    return tomorrow.toISOString().slice(0, 16);
  }
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const local = new Date(d.getTime() - d.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

export default function SuperAdminTestEnvironmentPage() {
  const { status: authStatus, handleAuthExpired } = useSuperAdminAuth();
  const [envData, setEnvData] = useState<TestEnvData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<SectionErrorState | null>(null);
  const requestGuardRef = useRef(createLatestRequestGuard());
  const [editingEventId, setEditingEventId] = useState<string | null>(null);
  const [selectedCallEventId, setSelectedCallEventId] = useState<string>("");

  const [title, setTitle] = useState("Demo Birthday Celebration");
  const [eventType, setEventType] = useState("birthday_party");
  const [organizerName, setOrganizerName] = useState("Aditya");
  const [startsAt, setStartsAt] = useState(() => toDatetimeLocalValue(undefined));
  const [venue, setVenue] = useState("The Sharma House");
  const [venueAddress, setVenueAddress] = useState("");
  const [eventTheme, setEventTheme] = useState("Royal Gold");
  const [dressCode, setDressCode] = useState("");
  const [description, setDescription] = useState("");
  const [additionalEventDetails, setAdditionalEventDetails] = useState("");
  const [voiceId, setVoiceId] = useState("shubh_enhi_ads");
  const [csvText, setCsvText] = useState("Mahesh,+919876543210");
  const [savingDemo, setSavingDemo] = useState(false);

  const [newGuestName, setNewGuestName] = useState("");
  const [newGuestPhone, setNewGuestPhone] = useState("");
  const [addingGuest, setAddingGuest] = useState(false);

  const [confirmReset, setConfirmReset] = useState(false);
  const [resetting, setResetting] = useState(false);

  const [callGuestName, setCallGuestName] = useState("Test Guest");
  const [phone, setPhone] = useState("");
  const [dispatching, setDispatching] = useState(false);
  const [expandedTranscriptId, setExpandedTranscriptId] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { signal, isLatest } = requestGuardRef.current.next();
    setLoading(true);
    setError(null);
    try {
      const next = await fetchSuperAdminJson(
        "/api/v1/super-admin/test-environment",
        normalizeTestEnvData,
        { signal, onAuthExpired: handleAuthExpired }
      );
      if (!isLatest()) return;
      setEnvData(next);
      if (!selectedCallEventId && next.demoEvents[0]?.id) {
        setSelectedCallEventId(next.demoEvents[0].id);
      }
    } catch (err) {
      if (isAbortError(err) || !isLatest()) return;
      const classified = classifySuperAdminError(err);
      setError({ kind: classified.kind, message: classified.message });
      notify.error(classified.message);
    } finally {
      if (isLatest()) setLoading(false);
    }
  }, [handleAuthExpired, selectedCallEventId]);

  useEffect(() => {
    if (authStatus !== "authenticated") return;
    void load();
    const guard = requestGuardRef.current;
    return () => guard.abort();
  }, [authStatus, load]);

  function loadEventIntoEditor(ev: TestEvent) {
    setEditingEventId(ev.id);
    setSelectedCallEventId(ev.id);
    setTitle(ev.title);
    setEventType(ev.eventType ?? "birthday_party");
    setOrganizerName(ev.organizerName ?? "");
    setStartsAt(toDatetimeLocalValue(ev.startsAt));
    setVenue(ev.venue ?? "");
    setVenueAddress(ev.venueAddress ?? "");
    setEventTheme(ev.eventTheme ?? "");
    setDressCode(ev.dressCode ?? "");
    setDescription(ev.description ?? "");
    setAdditionalEventDetails(ev.additionalEventDetails ?? "");
    setVoiceId(ev.defaultVoiceProfile?.speakerId ?? "shubh_enhi_ads");
  }

  function resetEditorToNew() {
    setEditingEventId(null);
    setTitle("Demo Birthday Celebration");
    setEventType("birthday_party");
    setOrganizerName("Aditya");
    setStartsAt(toDatetimeLocalValue(undefined));
    setVenue("The Sharma House");
    setVenueAddress("");
    setEventTheme("Royal Gold");
    setDressCode("");
    setDescription("");
    setAdditionalEventDetails("");
    setVoiceId("shubh_enhi_ads");
    setCsvText("Mahesh,+919876543210");
  }

  async function saveTestEvent(e: React.FormEvent) {
    e.preventDefault();
    const selectedVoice = envData?.voices.find((v) => v.voiceId === voiceId);
    setSavingDemo(true);
    try {
      if (editingEventId) {
        const res = await fetch("/api/v1/super-admin/test-environment", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "UPDATE_EVENT",
            eventId: editingEventId,
            title,
            eventType,
            organizerName,
            startsAt: startsAt ? new Date(startsAt).toISOString() : undefined,
            venue,
            venueAddress,
            eventTheme,
            dressCode,
            description,
            additionalEventDetails,
            voiceId,
            agentGender: selectedVoice?.gender ?? "male",
          }),
        });
        const json = (await res.json()) as { ok: boolean; error?: { message: string } };
        if (!res.ok || !json.ok) throw new Error(json.error?.message || "Failed to update test event");
        notify.success("Test event updated.");
      } else {
        const lines = csvText
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean);
        if (lines.length > 5) {
          notify.error("Test Environment allows a maximum of 5 recipients.");
          setSavingDemo(false);
          return;
        }
        const recipients = lines.map((line) => {
          const [name, phoneE164] = line.split(",").map((s) => s.trim());
          return { name: name || "Guest", phoneE164: phoneE164 || "" };
        });
        const res = await fetch("/api/v1/super-admin/test-environment", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "CREATE_DEMO",
            title,
            eventType,
            organizerName,
            startsAt: startsAt ? new Date(startsAt).toISOString() : undefined,
            venue,
            venueAddress,
            eventTheme,
            dressCode,
            description,
            additionalEventDetails,
            voiceId,
            agentGender: selectedVoice?.gender ?? "male",
            recipients,
          }),
        });
        const json = (await res.json()) as {
          ok: boolean;
          data?: { event?: { id: string } };
          error?: { message: string };
        };
        if (!res.ok || !json.ok) throw new Error(json.error?.message || "Failed to create test event");
        if (json.data?.event?.id) {
          setSelectedCallEventId(json.data.event.id);
        }
        notify.success("Test event & contacts created (Free for Super Admin).");
      }
      await load();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Failed to save test event");
    } finally {
      setSavingDemo(false);
    }
  }

  async function handleAddGuest(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedCallEventId) {
      notify.warn("Select a test event first.");
      return;
    }
    if (!newGuestName.trim() || !newGuestPhone.trim()) {
      notify.warn("Enter guest name and phone (+91XXXXXXXXXX).");
      return;
    }
    setAddingGuest(true);
    try {
      const res = await fetch("/api/v1/super-admin/test-environment", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "ADD_GUESTS",
          eventId: selectedCallEventId,
          recipients: [{ name: newGuestName.trim(), phoneE164: newGuestPhone.trim() }],
        }),
      });
      const json = (await res.json()) as { ok: boolean; error?: { message: string } };
      if (!res.ok || !json.ok) throw new Error(json.error?.message || "Failed to add guest");
      notify.success("Test guest added.");
      setNewGuestName("");
      setNewGuestPhone("");
      await load();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Failed to add guest");
    } finally {
      setAddingGuest(false);
    }
  }

  async function handleRemoveGuest(guestId: string) {
    try {
      const res = await fetch("/api/v1/super-admin/test-environment", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "DELETE_GUEST", guestId }),
      });
      if (!res.ok) throw new Error("Failed to remove guest");
      notify.info("Test guest removed.");
      await load();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Failed to remove guest");
    }
  }

  async function handleReset() {
    setResetting(true);
    try {
      const res = await fetch("/api/v1/super-admin/test-environment", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "RESET" }),
      });
      if (!res.ok) throw new Error("Failed to reset test data");
      notify.success("Isolated [TEST] events archived.");
      setConfirmReset(false);
      setEditingEventId(null);
      await load();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Reset failed");
    } finally {
      setResetting(false);
    }
  }

  async function handleSingleTestCall(e: React.FormEvent) {
    e.preventDefault();
    if (!phone.trim()) {
      notify.warn("Enter a destination phone number (+91XXXXXXXXXX).");
      return;
    }
    setDispatching(true);
    try {
      const res = await fetch("/api/v1/super-admin/test-call", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          phone: phone.trim(),
          eventId: selectedCallEventId || undefined,
          guestName: callGuestName.trim() || undefined,
          clientRequestId: `sa-test-${Date.now()}`,
        }),
      });
      const json = (await res.json()) as { ok: boolean; error?: { message: string } };
      if (!res.ok || !json.ok) throw new Error(json.error?.message || "Failed to initiate test call");
      notify.success("Controlled test call initiated (Zero credits deducted).");
      await load();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Test call failed");
    } finally {
      setDispatching(false);
    }
  }

  const voiceOptions = (envData?.voices ?? []).map((v) => ({
    value: v.voiceId,
    label: `${v.displayName} (${v.gender}) — ${v.voiceId}`,
    hint: `${v.model}${v.isDefault ? " · Default" : ""}`,
  }));

  const categoryOptions = (envData?.categories ?? []).map((c) => ({
    value: c.id,
    label: c.displayName,
  }));

  const activeEvent = (envData?.demoEvents ?? []).find((ev) => ev.id === selectedCallEventId) ?? null;

  return (
    <SuperAdminShell
      title="Test Environment (Free Super Admin Sandbox)"
      subtitle="Create & edit user-like events, manage up to 5 test guests, choose any of the 8 Sarvam voices, and run controlled test calls with zero credits — exclusive to Super Admin."
    >
      <ConfirmModal
        open={confirmReset}
        title="Reset Isolated Test Data?"
        message="This archives your [TEST] demo events without touching any customer organization records."
        confirmLabel="Reset Test Data"
        destructive
        busy={resetting}
        onCancel={() => setConfirmReset(false)}
        onConfirm={handleReset}
      />

      {error ? <SectionErrorBanner error={error} onRetry={() => void load()} /> : null}
      {loading && !envData ? <SectionLoadingBanner label="Loading Test Environment..." /> : null}

      <div
        style={{
          marginBottom: 16,
          padding: "12px 16px",
          borderRadius: 10,
          background: "#FFFFFF",
          border: "1px solid #721C2A",
          color: "#111113",
          fontSize: 13,
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 12,
        }}
      >
        <div>
          <strong style={{ color: "#721C2A" }}>Super Admin Free Testing Phase (Zero Credits Required):</strong>{" "}
          Super Admin can create events, add up to {envData?.limits.maxRecipients ?? 5} test guests, and place test calls without wallet credits. Normal Google OAuth users still require the ₹300 minimum top-up.
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button
            type="button"
            onClick={async () => {
              const res = await fetch("/api/v1/super-admin/test-environment", {
                method: "POST",
                credentials: "same-origin",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  action: "SIMULATE_CALL",
                  eventId: selectedCallEventId || undefined,
                  durationSeconds: 45,
                }),
              });
              if (res.ok) {
                notify.success("Simulated demo call & cost record created.");
                await load();
              } else {
                notify.error("Create a test event first to simulate a call.");
              }
            }}
            style={{ padding: "6px 12px", borderRadius: 8, border: "1px solid #D6D6D6", background: "#fff", color: "#111113", fontSize: 12.5, fontWeight: 600, cursor: "pointer" }}
          >
            Simulate Call Outcome
          </button>
          <button
            type="button"
            onClick={() => setConfirmReset(true)}
            style={{ padding: "6px 12px", borderRadius: 8, border: "1px solid #FECACA", background: "#FEF2F2", color: "#B91C1C", fontSize: 12.5, fontWeight: 600, cursor: "pointer" }}
          >
            Archive [TEST] Events
          </button>
        </div>
      </div>

      <Script src="/js/web-call.js" strategy="afterInteractive" />
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(360px, 1fr))", gap: 18, marginBottom: 20 }}>
        {/* Left: User-like Event Builder */}
        <section style={{ background: "#fff", border: "1px solid #E2E8F0", borderRadius: 12, padding: 20 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
            <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>
              {editingEventId ? "Edit Test Event" : "Create Test Event (User-Like Flow)"}
            </h2>
            {editingEventId ? (
              <button
                type="button"
                onClick={resetEditorToNew}
                style={{ padding: "5px 10px", borderRadius: 6, border: "1px solid #CBD5E1", background: "#F8FAFC", color: "#334155", fontSize: 12, cursor: "pointer" }}
              >
                + New Event
              </button>
            ) : null}
          </div>
          <form onSubmit={saveTestEvent} style={{ display: "flex", flexDirection: "column", gap: 11 }}>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Event Title (e.g., Prashant's 28th Birthday)"
              required
              style={{ padding: "9px 12px", borderRadius: 8, border: "1px solid #CBD5E1", fontSize: 13.5 }}
            />
            {categoryOptions.length > 0 ? (
              <CustomSelect
                id="test-env-category"
                label="Event Category (15 Supported Categories)"
                value={eventType}
                options={categoryOptions}
                onChange={setEventType}
              />
            ) : null}
            <div style={{ display: "flex", gap: 10 }}>
              <input
                value={organizerName}
                onChange={(e) => setOrganizerName(e.target.value)}
                placeholder="Organizer / Host Name"
                style={{ flex: 1, padding: "9px 12px", borderRadius: 8, border: "1px solid #CBD5E1", fontSize: 13.5 }}
              />
              <input
                type="datetime-local"
                value={startsAt}
                onChange={(e) => setStartsAt(e.target.value)}
                style={{ flex: 1, padding: "9px 12px", borderRadius: 8, border: "1px solid #CBD5E1", fontSize: 13.5 }}
              />
            </div>
            <div style={{ display: "flex", gap: 10 }}>
              <input
                value={venue}
                onChange={(e) => setVenue(e.target.value)}
                placeholder="Venue Name"
                style={{ flex: 1, padding: "9px 12px", borderRadius: 8, border: "1px solid #CBD5E1", fontSize: 13.5 }}
              />
              <input
                value={venueAddress}
                onChange={(e) => setVenueAddress(e.target.value)}
                placeholder="Venue Address (Optional)"
                style={{ flex: 1, padding: "9px 12px", borderRadius: 8, border: "1px solid #CBD5E1", fontSize: 13.5 }}
              />
            </div>
            <div style={{ display: "flex", gap: 10 }}>
              <input
                value={eventTheme}
                onChange={(e) => setEventTheme(e.target.value)}
                placeholder="Theme (e.g., Royal Gold)"
                style={{ flex: 1, padding: "9px 12px", borderRadius: 8, border: "1px solid #CBD5E1", fontSize: 13.5 }}
              />
              <input
                value={dressCode}
                onChange={(e) => setDressCode(e.target.value)}
                placeholder="Dress Code (Optional)"
                style={{ flex: 1, padding: "9px 12px", borderRadius: 8, border: "1px solid #CBD5E1", fontSize: 13.5 }}
              />
            </div>
            <input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Event Description / Main Person (e.g., Celebrating Prashant's 28th birthday)"
              style={{ padding: "9px 12px", borderRadius: 8, border: "1px solid #CBD5E1", fontSize: 13.5 }}
            />
            <input
              value={additionalEventDetails}
              onChange={(e) => setAdditionalEventDetails(e.target.value)}
              placeholder="Additional Instructions / Menu / Parking Notes (Optional)"
              style={{ padding: "9px 12px", borderRadius: 8, border: "1px solid #CBD5E1", fontSize: 13.5 }}
            />
            <CustomSelect
              id="test-env-voice"
              label="Sarvam Bulbul v4 Flash Voice (8 Verified Voices)"
              value={voiceId}
              options={voiceOptions}
              onChange={setVoiceId}
            />
            {!editingEventId ? (
              <div>
                <label htmlFor="test-csv" style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#475569", marginBottom: 4 }}>
                  Initial Test Recipients (Name,Phone — Max 5)
                </label>
                <textarea
                  id="test-csv"
                  rows={3}
                  value={csvText}
                  onChange={(e) => setCsvText(e.target.value)}
                  style={{ width: "100%", boxSizing: "border-box", padding: "8px 10px", borderRadius: 8, border: "1px solid #CBD5E1", fontSize: 13, fontFamily: "monospace" }}
                />
              </div>
            ) : null}
            <button
              type="submit"
              disabled={savingDemo}
              style={{ padding: "10px 14px", borderRadius: 8, border: "none", background: "#721C2A", color: "#fff", fontWeight: 600, fontSize: 13.5, cursor: "pointer" }}
            >
              {savingDemo ? "Saving..." : editingEventId ? "Save Event Changes" : "Create Free Test Event"}
            </button>
          </form>
        </section>

        {/* Right: Event Selector, Guest List & Controlled Test Call */}
        <section style={{ background: "#fff", border: "1px solid #E2E8F0", borderRadius: 12, padding: 20 }}>
          <h2 style={{ margin: "0 0 8px", fontSize: 16, fontWeight: 700 }}>Controlled Single Test Call & Guest List</h2>
          <p style={{ margin: "0 0 12px", fontSize: 13, color: "#64748B" }}>
            Max 5 recipients per event, Concurrency 1, Auto-retry disabled. Free for Super Admin only.
          </p>

          <div style={{ marginBottom: 14 }}>
            <label htmlFor="target-event-select" style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#475569", marginBottom: 4 }}>
              Selected Test Event ({(envData?.demoEvents ?? []).length})
            </label>
            <select
              id="target-event-select"
              value={selectedCallEventId}
              onChange={(e) => setSelectedCallEventId(e.target.value)}
              style={{ width: "100%", padding: "9px 10px", borderRadius: 8, border: "1px solid #CBD5E1", fontSize: 13.5, background: "#fff" }}
            >
              <option value="">Default Birthday Invitation Fallback</option>
              {(envData?.demoEvents ?? []).map((ev) => (
                <option key={ev.id} value={ev.id}>
                  {ev.title} ({ev.organizerName || "No organizer"} · {ev._count.guests} guests)
                </option>
              ))}
            </select>
            {activeEvent ? (
              <div style={{ marginTop: 6, display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12, color: "#475569" }}>
                <span>
                  Voice: <strong>{activeEvent.defaultVoiceProfile?.name ?? activeEvent.agentGender ?? "Default"}</strong> · Venue: {activeEvent.venue ?? "—"}
                </span>
                <button
                  type="button"
                  onClick={() => loadEventIntoEditor(activeEvent)}
                  style={{ padding: "3px 8px", borderRadius: 6, border: "1px solid #CBD5E1", background: "#F8FAFC", color: "#0F172A", fontSize: 11.5, fontWeight: 600, cursor: "pointer" }}
                >
                  Edit This Event
                </button>
              </div>
            ) : null}
          </div>

          <form onSubmit={handleSingleTestCall} style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 16 }}>
            <input
              type="text"
              value={callGuestName}
              onChange={(e) => setCallGuestName(e.target.value)}
              placeholder="Guest Name"
              style={{ width: 130, padding: "9px 10px", borderRadius: 8, border: "1px solid #CBD5E1", fontSize: 13.5 }}
            />
            <input
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+919876543210"
              style={{ flex: 1, minWidth: 150, padding: "9px 12px", borderRadius: 8, border: "1px solid #CBD5E1", fontSize: 13.5 }}
            />
            <button
              type="submit"
              disabled={dispatching}
              style={{ padding: "9px 16px", borderRadius: 8, border: "none", background: "#0F172A", color: "#fff", fontWeight: 600, fontSize: 13.5, cursor: "pointer" }}
            >
              {dispatching ? "Calling..." : "Trigger Test Call"}
            </button>
          </form>

          {activeEvent ? (
            <div style={{ marginBottom: 16, padding: 12, borderRadius: 8, background: "#F8FAFC", border: "1px solid #E2E8F0" }}>
              <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 8 }}>
                Event Guests ({(activeEvent.guests ?? []).length}/{envData?.limits.maxRecipients ?? 5})
              </div>
              <form onSubmit={handleAddGuest} style={{ display: "flex", gap: 6, marginBottom: 10 }}>
                <input
                  value={newGuestName}
                  onChange={(e) => setNewGuestName(e.target.value)}
                  placeholder="Add Guest Name"
                  style={{ flex: 1, padding: "6px 8px", borderRadius: 6, border: "1px solid #CBD5E1", fontSize: 12.5 }}
                />
                <input
                  value={newGuestPhone}
                  onChange={(e) => setNewGuestPhone(e.target.value)}
                  placeholder="+919876543210"
                  style={{ flex: 1, padding: "6px 8px", borderRadius: 6, border: "1px solid #CBD5E1", fontSize: 12.5 }}
                />
                <button
                  type="submit"
                  disabled={addingGuest || (activeEvent.guests ?? []).length >= (envData?.limits.maxRecipients ?? 5)}
                  style={{ padding: "6px 10px", borderRadius: 6, border: "none", background: "#721C2A", color: "#fff", fontSize: 12, fontWeight: 600, cursor: "pointer" }}
                >
                  {addingGuest ? "..." : "Add"}
                </button>
              </form>
              {(activeEvent.guests ?? []).length === 0 ? (
                <div style={{ fontSize: 12, color: "#64748B" }}>No guests added yet.</div>
              ) : (
                <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 6 }}>
                  {activeEvent.guests.map((g) => (
                    <li
                      key={g.id}
                      style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12.5, background: "#fff", padding: "6px 8px", borderRadius: 6, border: "1px solid #E2E8F0" }}
                    >
                      <div>
                        <strong>{g.name ?? "Guest"}</strong> · {g.phoneE164}
                        {g.rsvp ? (
                          <span style={{ marginLeft: 8, color: "#0F766E", fontWeight: 600 }}>
                            RSVP: {g.rsvp.status} ({g.rsvp.headcount ?? 1})
                          </span>
                        ) : null}
                      </div>
                      <div style={{ display: "flex", gap: 6 }}>
                        <button
                          type="button"
                          onClick={() => {
                            setCallGuestName(g.name ?? "Guest");
                            setPhone(g.phoneE164);
                          }}
                          style={{ padding: "2px 8px", borderRadius: 4, border: "1px solid #CBD5E1", background: "#fff", fontSize: 11.5, cursor: "pointer" }}
                        >
                          Select
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleRemoveGuest(g.id)}
                          style={{ padding: "2px 8px", borderRadius: 4, border: "1px solid #FECACA", background: "#FEF2F2", color: "#B91C1C", fontSize: 11.5, cursor: "pointer" }}
                        >
                          Remove
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : null}

          <h3 style={{ margin: "0 0 8px", fontSize: 14, fontWeight: 700 }}>Recent Test Call Results & Transcripts</h3>
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12.5 }}>
              <thead>
                <tr style={{ textAlign: "left", borderBottom: "1px solid #E2E8F0", color: "#64748B" }}>
                  <th style={{ padding: "6px" }}>Event / Guest</th>
                  <th style={{ padding: "6px" }}>Status</th>
                  <th style={{ padding: "6px" }}>RSVP</th>
                  <th style={{ padding: "6px" }}>Duration</th>
                  <th style={{ padding: "6px" }}>Transcript</th>
                </tr>
              </thead>
              <tbody>
                {(envData?.recentTestAttempts ?? []).map((a) => (
                  <React.Fragment key={a.id}>
                    <tr style={{ borderBottom: "1px solid #F1F5F9" }}>
                      <td style={{ padding: "6px" }}>
                        <div style={{ fontWeight: 600 }}>{a.callJob?.event?.title ?? "Test Call"}</div>
                        <div style={{ fontSize: 11.5, color: "#64748B" }}>{a.callJob?.guest?.name ?? a.id.slice(0, 10)}</div>
                      </td>
                      <td style={{ padding: "6px", fontWeight: 600 }}>{a.status}</td>
                      <td style={{ padding: "6px" }}>{a.transcript?.extractedRsvpStatus ?? "—"}</td>
                      <td style={{ padding: "6px" }}>{a.durationSeconds ?? 0}s</td>
                      <td style={{ padding: "6px" }}>
                        {a.transcript?.rawText ? (
                          <button
                            type="button"
                            onClick={() => setExpandedTranscriptId(expandedTranscriptId === a.id ? null : a.id)}
                            style={{ padding: "2px 8px", borderRadius: 4, border: "1px solid #CBD5E1", background: "#fff", fontSize: 11.5, cursor: "pointer" }}
                          >
                            {expandedTranscriptId === a.id ? "Hide" : "View"}
                          </button>
                        ) : (
                          <span style={{ color: "#94A3B8" }}>—</span>
                        )}
                      </td>
                    </tr>
                    {expandedTranscriptId === a.id && a.transcript?.rawText ? (
                      <tr>
                        <td colSpan={5} style={{ padding: "8px 10px", background: "#F8FAFC", fontSize: 12, whiteSpace: "pre-wrap", color: "#334155" }}>
                          {a.transcript.rawText}
                        </td>
                      </tr>
                    ) : null}
                  </React.Fragment>
                ))}
                {envData && (envData.recentTestAttempts ?? []).length === 0 ? (
                  <tr>
                    <td colSpan={5} style={{ padding: 10, textAlign: "center", color: "#64748B" }}>
                      No recent test call attempts.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {/* Centered Virtual Smartphone Web Call Experience */}
      <section
        aria-label="Virtual Smartphone Web Call"
        style={{
          marginBottom: 24,
          padding: "28px 16px",
          borderRadius: 16,
          background: "#F5F2EC",
          border: "1px solid #E7E5E4",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
        }}
      >
        <VirtualPhone
          eventId={activeEvent?.id ?? null}
          guestId={activeEvent?.guests?.[0]?.id ?? null}
          guestName={activeEvent?.guests?.[0]?.name || callGuestName || "Test Guest"}
          agentName={activeEvent?.defaultVoiceProfile?.name ?? "BakBak Voice Agent"}
          agentGender={activeEvent?.defaultVoiceProfile?.gender ?? activeEvent?.agentGender ?? "male"}
          voiceLabel={activeEvent?.defaultVoiceProfile?.speakerId ?? null}
          disabled={!activeEvent}
          disabledReason="Select or create a test event above to start a Web Call."
        />
      </section>
    </SuperAdminShell>
  );
}
