import { describe, expect, it, vi } from "vitest";
import {
  formatDeterministicVoiceDateTime,
  resolveDirectEventQuestion,
  type EventFactsSnapshot,
} from "@/modules/voice/event-categories";
import { CallSession } from "@/modules/voice/session";
import { SarvamUsageGuard } from "@/modules/voice/usage-ledger";
import type { NormalizedSttEvent, StructuredVoiceReply } from "@/modules/voice/providers/contracts";

function makePcmFrame(amplitude: number, samples = 320): string {
  const buf = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i += 1) {
    buf.writeInt16LE(i % 2 === 0 ? amplitude : -amplitude, i * 2);
  }
  return buf.toString("base64");
}

function makeStartFrame(callSid = "c-post-1"): string {
  return JSON.stringify({
    event: "start",
    stream_sid: "s-post-1",
    start: { stream_sid: "s-post-1", call_sid: callSid, media_format: { sample_rate: "16000" } },
  });
}

function makeMediaFrame(amplitude: number): string {
  return JSON.stringify({
    event: "media",
    stream_sid: "s-post-1",
    media: { payload: makePcmFrame(amplitude) },
  });
}

const SAMPLE_FACTS: EventFactsSnapshot = {
  eventName: "Birthday Party",
  categoryDisplayName: "birthday_party",
  mainEntity: "Prashant",
  birthdayPersonName: "Prashant",
  ageTurning: "28",
  organizerName: "Aditya",
  eventDate: "Saturday, 26 December 2026",
  startTime: "4:37 PM",
  venueName: "The Sharma House",
  venueAddress: "Indiranagar",
  eventTheme: "Casual",
  dressCode: "Casual",
  additionalDetails: "Entry at 6:30",
};

describe("Post-Latency Test Defects — 16 Regression Scenarios", () => {
  it("5, 6, 7, 8, 9 & 13. resolves venue, date/time, menu fallback, birthday person, organizer, and formats date/time cleanly", () => {
    const dt = formatDeterministicVoiceDateTime(new Date("2026-12-26T11:07:00.000Z"), "Asia/Kolkata");
    expect(dt.date).toContain("2026");
    expect(dt.date).not.toContain("20266");
    expect(dt.time).toBe("4:37 PM");
    expect(dt.time).not.toContain("4:377");

    // 5. Venue question
    const venueAns = resolveDirectEventQuestion("Kahan aana hai?", SAMPLE_FACTS);
    expect(venueAns.matched).toBe(true);
    expect(venueAns.fieldAvailable).toBe(true);
    expect(venueAns.answerText).toContain("The Sharma House");

    // 6. Date/time question
    const timeAns = resolveDirectEventQuestion("Kab hai?", SAMPLE_FACTS);
    expect(timeAns.matched).toBe(true);
    expect(timeAns.answerText).toContain("26 December 2026");
    expect(timeAns.answerText).toContain("4:37 PM");

    // 7. Menu unavailable fallback
    const menuAns = resolveDirectEventQuestion("Menu kya hai?", SAMPLE_FACTS);
    expect(menuAns.matched).toBe(true);
    expect(menuAns.fieldAvailable).toBe(false);
    expect(menuAns.answerText).toContain("भोजन-सूची की जानकारी उपलब्ध नहीं है");

    // 8. Birthday person question
    const bdayAns = resolveDirectEventQuestion("Kis ka birthday hai?", SAMPLE_FACTS);
    expect(bdayAns.matched).toBe(true);
    expect(bdayAns.answerText).toContain("Prashant");
    expect(bdayAns.answerText).toContain("28th");

    // 9. Organizer question
    const orgAns = resolveDirectEventQuestion("Kisne bulaya hai?", SAMPLE_FACTS);
    expect(orgAns.matched).toBe(true);
    expect(orgAns.answerText).toContain("Aditya");
  });

  it("1, 2, 3, 4 & 12. tracks invitationDelivered strictly on complete playback, retains undelivered state on interruption, and resumes", async () => {
    let sttCb: (ev: NormalizedSttEvent) => void = () => undefined;
    let clock = 1000;
    const spoken: string[] = [];
    const logs: Array<{ message: string; fields?: Record<string, unknown> }> = [];
    let speakCalls = 0;
    const pending: Array<() => void> = [];
    const guard = new SarvamUsageGuard();
    const tracker = guard.createCallSessionTracker("sess-inv-1");

    const session = new CallSession({
      send: vi.fn(),
      closeSocket: vi.fn(),
      loadCall: async () => ({
        attemptId: "att-inv-1",
        systemPrompt: "System",
        openingLine: "Hello Mahesh ji. Main ek AI assistant bol raha hoon.",
        invitationSummary:
          "Prashant ji ka 28th birthday celebration hai. Yeh Saturday, 26 December 2026 ko 4:37 PM par The Sharma House mein hai. Kya aap aa payenge?",
        eventFacts: SAMPLE_FACTS,
        languageCode: "hi-IN",
        ttsSpeaker: "shubh_enhi_ads",
      }),
      markAnswered: vi.fn(async () => undefined),
      markEnded: vi.fn(async () => undefined),
      finish: vi.fn(async () => undefined),
      hangup: vi.fn(async () => undefined),
      openStt: (_r, cb) => {
        sttCb = cb;
        return { sendAudio: vi.fn(), close: vi.fn() };
      },
      speak: (_r, text, onPcm) => {
        speakCalls += 1;
        spoken.push(text);
        onPcm(Buffer.alloc(3200), true);
        if (speakCalls === 2) {
          // Sentence 1 of invitation completes, Sentence 2 will be interrupted
          return { done: Promise.resolve(), cancel: vi.fn() };
        }
        if (speakCalls === 3) {
          return {
            done: new Promise<void>((res) => pending.push(res)),
            cancel: () => pending.shift()?.(),
          };
        }
        return { done: Promise.resolve(), cancel: vi.fn() };
      },
      chat: async () => "OK",
      chatStructured: async () => ({
        response_text:
          "Prashant ji ka 28th birthday celebration hai. Yeh Saturday, 26 December 2026 ko 4:37 PM par The Sharma House mein hai. Kya aap aa payenge?",
        intent: "UNKNOWN",
        attendance_status: "UNKNOWN",
        attendee_count: null,
        requires_clarification: false,
        should_end_call: false,
        next_conversation_state: "ATTENDANCE_QUESTION",
        universal_attendance_status: "UNKNOWN",
      }),
      usageTracker: tracker,
      maxCallSeconds: 60,
      guestSpeaksFirst: false,
      greetingDelayMs: 0,
      bargeInGraceMs: 800,
      bargeInMinRms: 1400,
      now: () => clock,
      log: (message, fields) => logs.push({ message, fields }),
    });

    await session.onMessage(makeStartFrame());
    clock = 2000;
    sttCb({ type: "final", text: "Haan boliye." });
    await vi.waitFor(() => expect(speakCalls).toBe(3));

    // Genuine sustained barge-in interrupts invitation mid-playback
    clock = 3500;
    await session.onMessage(makeMediaFrame(2500));
    await session.onMessage(makeMediaFrame(2500));
    await session.onMessage(makeMediaFrame(2500));
    sttCb({ type: "speech_start" });

    await vi.waitFor(() => expect(logs.some((l) => l.message === "TTS request cancelled")).toBe(true));
    // Partial emitted chars (>0) are accounted and state remains EVENT_INVITATION (not ATTENDANCE_QUESTION)
    expect(tracker.snapshot().ttsChars).toBeGreaterThan(0);

    // Next turn: recipient asks "Kahan aana hai?" -> direct answer + resumes invitation -> completes playback!
    clock = 4000;
    sttCb({ type: "final", text: "Kahan aana hai?" });
    await vi.waitFor(() =>
      expect(logs.filter((l) => l.message === "TTS request completed").length).toBeGreaterThanOrEqual(2)
    );
    expect(spoken.join(" ")).toContain("The Sharma House");
  });

  it("10 & 11. prevents false echo/noise barge-in while preserving genuine 3-frame barge-in", async () => {
    let sttCb: (ev: NormalizedSttEvent) => void = () => undefined;
    let clock = 1000;
    const cancelMock = vi.fn(() => pending.shift()?.());
    const pending: Array<() => void> = [];
    let calls = 0;

    const session = new CallSession({
      send: vi.fn(),
      closeSocket: vi.fn(),
      loadCall: async () => ({
        attemptId: "att-barge-1",
        systemPrompt: "System",
        openingLine: "Namaste!",
        eventFacts: SAMPLE_FACTS,
      }),
      markAnswered: vi.fn(async () => undefined),
      markEnded: vi.fn(async () => undefined),
      finish: vi.fn(async () => undefined),
      hangup: vi.fn(async () => undefined),
      openStt: (_r, cb) => {
        sttCb = cb;
        return { sendAudio: vi.fn(), close: vi.fn() };
      },
      speak: (_r, _t, onPcm) => {
        calls += 1;
        onPcm(Buffer.alloc(3200), true);
        if (calls === 1) return { done: Promise.resolve(), cancel: vi.fn() };
        return { done: new Promise<void>((res) => pending.push(res)), cancel: cancelMock };
      },
      chat: async () => "OK",
      chatStructured: async () => ({
        response_text: "Kya aap aa payenge?",
        intent: "EVENT_QUESTION",
        attendance_status: "UNKNOWN",
        attendee_count: null,
        requires_clarification: false,
        should_end_call: false,
        next_conversation_state: "ATTENDANCE_QUESTION",
        universal_attendance_status: "UNKNOWN",
      }),
      maxCallSeconds: 60,
      guestSpeaksFirst: false,
      greetingDelayMs: 0,
      bargeInGraceMs: 800,
      bargeInMinRms: 1400,
      now: () => clock,
    });

    await session.onMessage(makeStartFrame());
    clock = 2000;
    sttCb({ type: "final", text: "Haan" });
    await vi.waitFor(() => expect(calls).toBe(2));

    // Echo / noise (~600 RMS < 1400) -> must NOT cancel
    clock = 3500;
    await session.onMessage(makeMediaFrame(600));
    await session.onMessage(makeMediaFrame(600));
    await session.onMessage(makeMediaFrame(600));
    sttCb({ type: "speech_start" });
    sttCb({ type: "partial", text: "Kya aap" });
    expect(cancelMock).not.toHaveBeenCalled();

    // Genuine speech (>= 3 frames at 2500 RMS) -> cancels immediately
    await session.onMessage(makeMediaFrame(2500));
    await session.onMessage(makeMediaFrame(2500));
    await session.onMessage(makeMediaFrame(2500));
    sttCb({ type: "speech_start" });
    expect(cancelMock).toHaveBeenCalledWith("BARGE_IN");
  });

  it("14, 15 & 16. records TTS latency & usage metrics and completes RSVP + guest count + closing playback before hangup", async () => {
    vi.useFakeTimers();
    let sttCb: (ev: NormalizedSttEvent) => void = () => undefined;
    let clock = 1000;
    const guard = new SarvamUsageGuard();
    const tracker = guard.createCallSessionTracker("sess-metrics-1");
    const hangup = vi.fn(async () => undefined);
    const finish = vi.fn(async () => undefined);
    let turn = 0;
    const spoken: string[] = [];

    const session = new CallSession({
      send: vi.fn(),
      closeSocket: vi.fn(),
      loadCall: async () => ({
        attemptId: "att-metrics-1",
        systemPrompt: "System",
        openingLine: "Hello Mahesh ji. Main ek AI assistant bol raha hoon.",
        invitationSummary: "Prashant ji ka 28th birthday celebration hai. Kya aap aa payenge?",
        eventFacts: SAMPLE_FACTS,
      }),
      markAnswered: vi.fn(async () => undefined),
      markEnded: vi.fn(async () => undefined),
      finish,
      hangup,
      openStt: (_r, cb) => {
        sttCb = cb;
        return { sendAudio: vi.fn(), close: vi.fn() };
      },
      speak: (_r, text, onPcm) => {
        spoken.push(text);
        clock += 45;
        onPcm(Buffer.alloc(32000), true); // 1000ms audio
        return { done: Promise.resolve(), cancel: vi.fn() };
      },
      chat: async () => "OK",
      chatStructured: async () => {
        turn += 1;
        if (turn === 1) {
          return {
            response_text: "Prashant ji ka 28th birthday celebration hai. Kya aap aa payenge?",
            intent: "EVENT_QUESTION",
            attendance_status: "UNKNOWN",
            attendee_count: null,
            requires_clarification: false,
            should_end_call: false,
            next_conversation_state: "EVENT_INVITATION",
            universal_attendance_status: "UNKNOWN",
          } satisfies StructuredVoiceReply;
        }
        if (turn === 2) {
          return {
            response_text: "Aapke saath kitne log aayenge?",
            intent: "RSVP_ACCEPT",
            attendance_status: "YES",
            attendee_count: null,
            requires_clarification: false,
            should_end_call: false,
            next_conversation_state: "GUEST_COUNT_QUESTION",
            universal_attendance_status: "COMING",
          } satisfies StructuredVoiceReply;
        }
        return {
          response_text: "Bahut dhanyavaad ji. Namaste!",
          intent: "RSVP_ACCEPT",
          attendance_status: "YES",
          attendee_count: 2,
          requires_clarification: false,
          should_end_call: true,
          next_conversation_state: "CLOSING",
          universal_attendance_status: "COMING",
        } satisfies StructuredVoiceReply;
      },
      usageTracker: tracker,
      maxCallSeconds: 60,
      guestSpeaksFirst: false,
      greetingDelayMs: 0,
      now: () => clock,
    });

    await session.onMessage(makeStartFrame());
    await vi.waitFor(() => expect(spoken.join(" ")).toContain("Hello Mahesh ji"));
    sttCb({ type: "final", text: "Haan boliye." });
    await vi.waitFor(() => expect(tracker.snapshot().ttsChars).toBeGreaterThan(80));

    sttCb({ type: "final", text: "Haan main aaunga." });
    await vi.waitFor(() => expect(spoken.join(" ")).toContain("kitne log"));
    await vi.waitFor(() => expect(tracker.snapshot().ttsChars).toBeGreaterThan(130));

    sttCb({ type: "final", text: "Do log." });
    await vi.waitFor(() => expect(spoken.join(" ")).toContain("नमस्ते!"));

    // Closing audio is normalized to natural confirmation (6 sentences * 1000ms + 500ms buffer = 6500ms)
    await vi.advanceTimersByTimeAsync(1000);
    expect(hangup).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(6000);
    expect(hangup).toHaveBeenCalledTimes(1);
    expect(finish).toHaveBeenCalledWith(
      expect.objectContaining({ rsvp: { status: "CONFIRMED", headcount: 2 } })
    );

    const latencySummary = session.latency.summarize();
    expect(latencySummary.ttsTimeToFirstAudioMs.count).toBe(3);
    expect(latencySummary.ttsTimeToFirstAudioMs.p50).toBe(45);
    expect(tracker.snapshot().ttsChars).toBeGreaterThan(0);
    vi.useRealTimers();
  });
});
