import { describe, expect, it, vi } from "vitest";
import { hangupExotelCall } from "@/modules/telephony/exotel.adapter";
import { computePcm16Rms } from "@/modules/voice/audio";
import { CallSession, type SessionDeps } from "@/modules/voice/session";
import {
  buildCompleteCategoryInvitation,
  buildGenderedOpeningAndPurpose,
} from "@/modules/voice/event-categories";
import {
  buildUniversalSystemPrompt,
  extractStructuredEventDetails,
  resolveOrganizerIdentity,
  validateStateTransition,
} from "@/modules/voice/universal-agent";
import { buildOpeningLine } from "@/modules/voice/prompt";
import { SarvamUsageGuard } from "@/modules/voice/usage-ledger";
import type { NormalizedSttEvent, StructuredVoiceReply } from "@/modules/voice/providers/contracts";

function makePcmFrame(amplitude: number, samples = 320): string {
  const buf = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i += 1) {
    buf.writeInt16LE(i % 2 === 0 ? amplitude : -amplitude, i * 2);
  }
  return buf.toString("base64");
}

function makeStartFrame(callSid = "call-stab-1", streamSid = "stream-stab-1", sampleRate = "16000"): string {
  return JSON.stringify({
    event: "start",
    stream_sid: streamSid,
    start: {
      stream_sid: streamSid,
      call_sid: callSid,
      media_format: { sample_rate: sampleRate },
    },
  });
}

function makeMediaFrame(amplitude: number): string {
  return JSON.stringify({
    event: "media",
    stream_sid: "stream-stab-1",
    media: { payload: makePcmFrame(amplitude) },
  });
}

function createHarness(overrides: Partial<SessionDeps> = {}) {
  let sttCb: (event: NormalizedSttEvent) => void = () => undefined;
  let clock = 1000;
  const sent: string[] = [];
  const logs: Array<{ message: string; fields?: Record<string, unknown> }> = [];
  const markEnded = vi.fn(async () => undefined);
  const finish = vi.fn(async () => undefined);
  const hangup = vi.fn(async () => undefined);
  const closeSocket = vi.fn();

  const deps: SessionDeps = {
    send: (text) => sent.push(text),
    closeSocket,
    loadCall: async () => ({
      attemptId: "att-stab-1",
      systemPrompt: buildUniversalSystemPrompt({
        eventContext: {
          eventName: "Aditya Birthday",
          organizerName: "Aditya",
          contactName: "Mahesh",
          preferredLanguage: "hi-IN",
          agentGender: "male",
        },
      }),
      openingLine: "नमस्ते महेश जी! मैं BakBak.ai का AI असिस्टेंट हूँ। क्या आप आ पाएँगे?",
      languageCode: "hi-IN",
      ttsSpeaker: "shubh_enhi_ads",
      ttsModel: "bulbul:v4-flash",
    }),
    markAnswered: vi.fn(async () => undefined),
    markEnded,
    finish,
    hangup,
    openStt: (_rate, onEvent) => {
      sttCb = onEvent;
      return { sendAudio: vi.fn(), close: vi.fn() };
    },
    speak: (_rate, _text, onPcm) => {
      onPcm(Buffer.alloc(3200), true); // 100ms of 16kHz PCM
      return { done: Promise.resolve(), cancel: vi.fn() };
    },
    chat: async () => "ठीक है।",
    maxCallSeconds: 60,
    greetingDelayMs: 0,
    guestSpeaksFirst: false,
    bargeInGraceMs: 800,
    now: () => clock,
    log: (message, fields) => logs.push({ message, fields }),
    ...overrides,
  };

  const session = new CallSession(deps);
  return {
    session,
    deps,
    sent,
    logs,
    markEnded,
    finish,
    hangup,
    closeSocket,
    emitStt: (ev: NormalizedSttEvent) => sttCb(ev),
    setNow: (ms: number) => {
      clock = ms;
    },
  };
}

describe("Voice Runtime & Conversation State Permanent Stabilization", () => {
  it("1. enforces deterministic conversation state transitions across all 8 states", () => {
    expect(validateStateTransition("WAITING_FOR_GREETING", "INTRODUCTION", { intent: "GREETING" })).toBe("INTRODUCTION");
    expect(validateStateTransition("INTRODUCTION", "EVENT_INVITATION", { intent: "EVENT_QUESTION" })).toBe("EVENT_INVITATION");
    expect(validateStateTransition("EVENT_INVITATION", "EVENT_DETAILS", { intent: "EVENT_QUESTION" })).toBe("EVENT_DETAILS");
    expect(
      validateStateTransition("EVENT_DETAILS", "ATTENDANCE_QUESTION", {
        intent: "EVENT_QUESTION",
        invitationDelivered: true,
      })
    ).toBe("ATTENDANCE_QUESTION");
    expect(
      validateStateTransition("ATTENDANCE_QUESTION", "GUEST_COUNT_QUESTION", {
        intent: "RSVP_ACCEPT",
        attendanceStatus: "COMING",
        guestCount: null,
      })
    ).toBe("GUEST_COUNT_QUESTION");
    expect(
      validateStateTransition("GUEST_COUNT_QUESTION", "CLOSING", {
        intent: "RSVP_ACCEPT",
        attendanceStatus: "COMING",
        guestCount: 3,
      })
    ).toBe("CLOSING");
    expect(
      validateStateTransition("CLOSING", "COMPLETED", {
        intent: "GOODBYE",
        attendanceStatus: "COMING",
        guestCount: 3,
      })
    ).toBe("COMPLETED");
  });

  it("2 & 3. prevents GREETING from resetting an active RSVP conversation and avoids repeating answered questions", async () => {
    const seenSystemPrompts: string[] = [];
    let turn = 0;
    const h = createHarness({
      chatStructured: vi.fn(async (messages) => {
        seenSystemPrompts.push(messages[0]?.content ?? "");
        turn += 1;
        if (turn === 1) {
          return {
            response_text: "बहुत अच्छा! आपके साथ कुल कितने लोग आएँगे?",
            intent: "RSVP_ACCEPT",
            attendance_status: "YES",
            attendee_count: null,
            requires_clarification: false,
            should_end_call: false,
            next_conversation_state: "GUEST_COUNT_QUESTION",
            universal_attendance_status: "COMING",
          } satisfies StructuredVoiceReply;
        }
        // Even if LLM mistakenly classifies turn 2 as GREETING and proposes INTRODUCTION:
        return {
          response_text: "जी बताइए, कितने लोग आएँगे?",
          intent: "GREETING",
          attendance_status: "UNKNOWN",
          attendee_count: null,
          requires_clarification: false,
          should_end_call: false,
          next_conversation_state: "INTRODUCTION",
          universal_attendance_status: "UNKNOWN",
        } satisfies StructuredVoiceReply;
      }),
    });

    await h.session.onMessage(makeStartFrame());
    h.emitStt({ type: "final", text: "Haan main aaunga" });
    await vi.waitFor(() => expect(turn).toBe(1));

    h.emitStt({ type: "final", text: "Hello?" });
    await vi.waitFor(() => expect(turn).toBe(2));

    const completedLogs = h.logs.filter((l) => l.message === "LLM request completed");
    expect(completedLogs[0]?.fields?.state).toBe("GUEST_COUNT_QUESTION");
    // Turn 2 must NOT regress to INTRODUCTION or WAITING_FOR_GREETING
    expect(completedLogs[1]?.fields?.state).toBe("GUEST_COUNT_QUESTION");
    // Turn 2 prompt must inform LLM that attendance is already answered
    expect(seenSystemPrompts[1]).toContain("Known Attendance Status: COMING (ALREADY ANSWERED");
  });

  it("4 & 5. persists attendance and guest count independently and handles MAYBE separately from COMING/NOT_COMING", async () => {
    expect(
      validateStateTransition("ATTENDANCE_QUESTION", "CLOSING", {
        intent: "RSVP_MAYBE",
        attendanceStatus: "MAYBE",
        guestCount: null,
      })
    ).toBe("ATTENDANCE_QUESTION");

    let turn = 0;
    const h = createHarness({
      chatStructured: vi.fn(async () => {
        turn += 1;
        if (turn === 1) {
          return {
            response_text: "ठीक है, आपके साथ कितने लोग आएँगे?",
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
          response_text: "धन्यवाद! 3 लोगों की जानकारी नोट कर ली है। नमस्ते!",
          intent: "RSVP_ACCEPT",
          attendance_status: "UNKNOWN",
          attendee_count: 3,
          requires_clarification: false,
          should_end_call: true,
          next_conversation_state: "CLOSING",
          universal_attendance_status: "UNKNOWN",
        } satisfies StructuredVoiceReply;
      }),
    });

    await h.session.onMessage(makeStartFrame());
    h.emitStt({ type: "final", text: "Haan" });
    await vi.waitFor(() => expect(turn).toBe(1));
    h.emitStt({ type: "final", text: "Teen log" });
    await vi.waitFor(() => expect(turn).toBe(2));

    await h.session.end("AGENT_CLOSED");
    expect(h.finish).toHaveBeenCalledWith(
      expect.objectContaining({
        rsvp: { status: "CONFIRMED", headcount: 3 },
      })
    );
  });

  it("6. logs structured TTS lifecycle fields and distinguishes provider audio from completed playback", async () => {
    const h = createHarness();
    await h.session.onMessage(makeStartFrame());

    const completed = h.logs.find((l) => l.message === "TTS request completed");
    expect(completed?.fields).toMatchObject({
      model: "bulbul:v4-flash",
      speaker: "shubh_enhi_ads",
      success: true,
      decodedBytes: 9600,
      audioDurationMs: 300,
      framesSent: 3,
      playbackCompleted: true,
      cancellationReason: null,
    });
    expect(typeof completed?.fields?.ttsRequestId).toBe("string");
  });

  it("7 & 8. triggers barge-in on genuine speech, ignores low-energy background noise and agent playback", async () => {
    expect(computePcm16Rms(Buffer.from(makePcmFrame(50), "base64"))).toBeLessThan(100);
    expect(computePcm16Rms(Buffer.from(makePcmFrame(3000), "base64"))).toBeGreaterThan(2000);

    const pending: Array<() => void> = [];
    let speakCall = 0;
    const cancelMock = vi.fn(() => {
      pending.shift()?.();
    });
    const h = createHarness({
      bargeInGraceMs: 800,
      bargeInMinRms: 450,
      loadCall: async () => ({
        attemptId: "att-stab-1",
        systemPrompt: "System",
        openingLine: "नमस्ते!",
        languageCode: "hi-IN",
        ttsSpeaker: "shubh_enhi_ads",
      }),
      speak: (_r, _t, onPcm) => {
        speakCall += 1;
        onPcm(Buffer.alloc(3200), true);
        if (speakCall === 1) return { done: Promise.resolve(), cancel: vi.fn() };
        return {
          done: new Promise<void>((res) => pending.push(res)),
          cancel: cancelMock,
        };
      },
      chatStructured: async () => ({
        response_text: "क्या आप कार्यक्रम में आ पाएँगे?",
        intent: "EVENT_QUESTION",
        attendance_status: "UNKNOWN",
        attendee_count: null,
        requires_clarification: false,
        should_end_call: false,
        next_conversation_state: "ATTENDANCE_QUESTION",
        universal_attendance_status: "UNKNOWN",
      }),
    });

    await h.session.onMessage(makeStartFrame());
    h.setNow(2000);
    h.emitStt({ type: "final", text: "Kab hai?" });
    await vi.waitFor(() => expect(speakCall).toBe(2));

    // Low-energy background noise / echo after grace period -> must NOT trigger barge-in
    h.setNow(3500);
    await h.session.onMessage(makeMediaFrame(50));
    h.emitStt({ type: "speech_start" });
    expect(cancelMock).not.toHaveBeenCalled();
    expect(h.sent.some((f) => f.includes('"clear"'))).toBe(false);

    // Genuine sustained high-energy guest speech (>= 3 frames) after grace period -> MUST trigger barge-in
    await h.session.onMessage(makeMediaFrame(3000));
    await h.session.onMessage(makeMediaFrame(3000));
    await h.session.onMessage(makeMediaFrame(3000));
    h.emitStt({ type: "speech_start" });
    expect(cancelMock).toHaveBeenCalledWith("BARGE_IN");
    expect(h.sent.some((f) => f.includes('"clear"'))).toBe(true);

    pending.shift()?.();
  });

  it("9. allows similar TTS across different turns while blocking duplicate TTS within the same turn", async () => {
    const guard = new SarvamUsageGuard();
    const tracker = guard.createCallSessionTracker("sess-dup-turns");

    // Turn 1: allowed
    expect(tracker.checkAndReserveTts("क्या आप आ पाएँगे?", { turnId: 1 }).allowed).toBe(true);
    // Same turn 1 duplicate: blocked
    expect(tracker.checkAndReserveTts("क्या आप आ पाएँगे?", { turnId: 1 })).toEqual({
      allowed: false,
      reason: "DUPLICATE_TTS_PREVENTED",
    });
    // Turn 2 with identical text: ALLOWED (different turn)
    expect(tracker.checkAndReserveTts("क्या आप आ पाएँगे?", { turnId: 2 }).allowed).toBe(true);
  });

  it("10 & 11. enforces 60s max duration and plays closing audio before hangup", async () => {
    vi.useFakeTimers();
    const h = createHarness({
      maxCallSeconds: 60,
      speak: (_r, _t, onPcm) => {
        onPcm(Buffer.alloc(64000), true); // 2000ms of 16kHz PCM
        return { done: Promise.resolve(), cancel: vi.fn() };
      },
      chatStructured: async () => ({
        response_text: "बहुत धन्यवाद, नमस्ते!",
        intent: "RSVP_DECLINE",
        attendance_status: "NO",
        attendee_count: 0,
        requires_clarification: false,
        should_end_call: true,
        next_conversation_state: "CLOSING",
        universal_attendance_status: "NOT_COMING",
      }),
    });

    await h.session.onMessage(makeStartFrame());
    // At 20s, call must still be active (not prematurely killed at 18s)
    await vi.advanceTimersByTimeAsync(20_000);
    expect(h.session.isEnded).toBe(false);

    // Trigger closing turn
    h.emitStt({ type: "final", text: "Nahi aa paunga" });
    await vi.advanceTimersByTimeAsync(100);
    // Closing audio is 2000ms + 500ms buffer = 2500ms; at 1000ms hangup must NOT have fired yet
    await vi.advanceTimersByTimeAsync(1000);
    expect(h.hangup).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(2000);
    expect(h.hangup).toHaveBeenCalledTimes(1);
    expect(h.session.isEnded).toBe(true);
    vi.useRealTimers();
  });

  it("12. cancels in-flight LLM work on call termination and prevents late RSVP/usage writes", async () => {
    const guard = new SarvamUsageGuard();
    const tracker = guard.createCallSessionTracker("sess-cancel-1");
    let resolveLlm: (val: StructuredVoiceReply) => void = () => undefined;
    let receivedSignal: AbortSignal | undefined;

    const h = createHarness({
      usageTracker: tracker,
      chatStructured: (_msgs, opts) => {
        receivedSignal = opts?.signal;
        return new Promise<StructuredVoiceReply>((resolve) => {
          resolveLlm = resolve;
        });
      },
    });

    await h.session.onMessage(makeStartFrame());
    h.emitStt({ type: "final", text: "Haan aaunga" });
    await vi.waitFor(() => expect(receivedSignal).toBeDefined());
    expect(receivedSignal?.aborted).toBe(false);

    await h.session.end("CALLER_ENDED");
    expect(receivedSignal?.aborted).toBe(true);
    expect(tracker.isEnded).toBe(true);

    // Late LLM resolution after call ended must NOT write usage or change state
    const entriesBefore = tracker.snapshot().entries.length;
    resolveLlm({
      response_text: "Late reply",
      intent: "RSVP_ACCEPT",
      attendance_status: "YES",
      attendee_count: 2,
      requires_clarification: false,
      should_end_call: false,
      next_conversation_state: "GUEST_COUNT_QUESTION",
      universal_attendance_status: "COMING",
    });
    await new Promise((r) => setTimeout(r, 20));
    tracker.recordLlmUsage("sarvam-llm", 10, 10);
    expect(tracker.snapshot().entries.length).toBe(entriesBefore);
  });

  it("13. classifies Exotel ActiveLegs 401 with diagnosticCategory and does not retry", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("Unauthorized", { status: 401 }));
    const res = await hangupExotelCall(
      {
        accountSid: "acc_1",
        apiKey: "key_1",
        apiToken: "tok_1",
        subdomain: "api.exotel.com",
        fetchFn: fetchMock as unknown as typeof fetch,
      },
      "call_401"
    );
    expect(res.ok).toBe(false);
    expect(res.retryable).toBe(false);
    expect(res.errorCode).toBe("EXOTEL_AUTH_FORBIDDEN");
    expect(res.diagnosticCategory).toBe("EXOTEL_ACTIVE_LEGS_UNAUTHORIZED");
    expect(res.httpStatus).toBe(401);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("14. enforces usage accounting distinction (ATTEMPTED vs BLOCKED_DUPLICATE vs OK) and idempotency", () => {
    const guard = new SarvamUsageGuard();
    const tracker = guard.createCallSessionTracker("sess-usage-1");

    const r1 = tracker.checkAndReserveTts("Namaste", { turnId: 1, requestId: "req-1" });
    expect(r1.allowed).toBe(true);
    // Duplicate within same turn -> BLOCKED_DUPLICATE, NOT_CHARGED
    const rDup = tracker.checkAndReserveTts("Namaste", { turnId: 1, requestId: "req-dup" });
    expect(rDup.allowed).toBe(false);
    // Commit req-1 twice -> idempotent, only one OK entry
    tracker.commitTtsSuccess(7, { requestId: "req-1" });
    tracker.commitTtsSuccess(7, { requestId: "req-1" });

    const snap = tracker.snapshot();
    const ttsEntries = snap.entries.filter((e) => e.provider === "sarvam-tts");
    expect(ttsEntries.map((e) => e.outcome)).toEqual(["ATTEMPTED", "BLOCKED_DUPLICATE", "OK"]);
    expect(ttsEntries[0]?.billingBasis).toBe("NOT_CHARGED");
    expect(ttsEntries[1]?.billingBasis).toBe("NOT_CHARGED");
    expect(ttsEntries[2]?.billingBasis).toBe("APP_ESTIMATE");
    expect(snap.ttsChars).toBe(7);
  });

  it("15. runs full invitation conversation without repeating greeting on 'Haan' or 'Haan boliye'", async () => {
    vi.useFakeTimers();
    const spoken: string[] = [];
    let turn = 0;
    const h = createHarness({
      loadCall: async () => ({
        attemptId: "att-full-conv",
        systemPrompt: buildUniversalSystemPrompt({
          eventContext: {
            eventName: "Aditya Birthday",
            organizerName: "Aditya",
            contactName: "Mahesh",
            preferredLanguage: "hi-IN",
            agentGender: "female",
          },
        }),
        openingLine: "Hello Mahesh ji, main ek AI assistant bol rahi hoon.",
        languageCode: "hi-IN",
        ttsSpeaker: "shubh_enhi_ads",
      }),
      speak: (_r, text, onPcm) => {
        spoken.push(text);
        onPcm(Buffer.alloc(32000), true); // 1000ms audio
        return { done: Promise.resolve(), cancel: vi.fn() };
      },
      chatStructured: vi.fn(async () => {
        turn += 1;
        if (turn === 1) {
          // Simulate LLM misbehaving on "Haan." by proposing GREETING & repeating openingLine
          return {
            response_text: "Hello Mahesh ji, main ek AI assistant bol rahi hoon.",
            intent: "GREETING",
            attendance_status: "UNKNOWN",
            attendee_count: null,
            requires_clarification: false,
            should_end_call: false,
            next_conversation_state: "INTRODUCTION",
            universal_attendance_status: "UNKNOWN",
          } satisfies StructuredVoiceReply;
        }
        if (turn === 2) {
          // Recipient: "Haan boliye." -> Agent continues invitation
          return {
            response_text: "Aditya ji ke birthday par aapko invite karne ke liye call kiya hai. Kya aap aa payenge?",
            intent: "EVENT_QUESTION",
            attendance_status: "UNKNOWN",
            attendee_count: null,
            requires_clarification: false,
            should_end_call: false,
            next_conversation_state: "ATTENDANCE_QUESTION",
            universal_attendance_status: "UNKNOWN",
          } satisfies StructuredVoiceReply;
        }
        if (turn === 3) {
          // Recipient: "Main aaunga." -> Agent asks guest count
          return {
            response_text: "Bahut accha! Aapke saath kul kitne log aayenge?",
            intent: "RSVP_ACCEPT",
            attendance_status: "YES",
            attendee_count: null,
            requires_clarification: false,
            should_end_call: false,
            next_conversation_state: "GUEST_COUNT_QUESTION",
            universal_attendance_status: "COMING",
          } satisfies StructuredVoiceReply;
        }
        // Recipient: "Do log." -> Agent confirms and closes naturally
        return {
          response_text: "Dhanyawad Mahesh ji, 2 logon ki jaankari note kar li hai. Namaste!",
          intent: "RSVP_ACCEPT",
          attendance_status: "YES",
          attendee_count: 2,
          requires_clarification: false,
          should_end_call: true,
          next_conversation_state: "CLOSING",
          universal_attendance_status: "COMING",
        } satisfies StructuredVoiceReply;
      }),
    });

    await h.session.onMessage(makeStartFrame());
    expect(spoken.filter((s) => s === "Hello Mahesh ji, main ek AI assistant bol rahi hoon.")).toHaveLength(1);

    h.emitStt({ type: "final", text: "Haan." });
    await vi.waitFor(() => expect(spoken.length).toBeGreaterThan(1));
    // Anti-loop guard must have replaced the repeated greeting
    expect(spoken.filter((s) => s === "Hello Mahesh ji, main ek AI assistant bol rahi hoon.")).toHaveLength(1);

    h.emitStt({ type: "final", text: "Haan boliye." });
    await vi.waitFor(() => expect(spoken.join(" ")).toContain("Kya aap aa payenge?"));

    h.emitStt({ type: "final", text: "Main aaunga." });
    await vi.waitFor(() => expect(spoken.join(" ")).toContain("kul kitne log"));

    h.emitStt({ type: "final", text: "Do log." });
    await vi.waitFor(() => expect(spoken.join(" ")).toContain("Namaste!"));

    // Closing audio is 2000ms (2 sentences * 1000ms) + 500ms buffer = 2500ms; hangup must not happen before playout
    await vi.advanceTimersByTimeAsync(500);
    expect(h.hangup).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(2500);
    expect(h.hangup).toHaveBeenCalledTimes(1);
    expect(h.finish).toHaveBeenCalledWith(
      expect.objectContaining({
        rsvp: { status: "CONFIRMED", headcount: 2 },
      })
    );
    expect(h.logs.some((l) => l.message === "Greeting latency breakdown")).toBe(true);
    vi.useRealTimers();
  });

  it("16. handles silence/unclear speech without repeating greeting and allows explicit repeat request", async () => {
    const spoken: string[] = [];
    const chatMock = vi.fn(async () => ({
      response_text: "Hello Mahesh ji, main ek AI assistant bol rahi hoon.",
      intent: "EVENT_QUESTION" as const,
      attendance_status: "UNKNOWN" as const,
      attendee_count: null,
      requires_clarification: false,
      should_end_call: false,
      next_conversation_state: "INTRODUCTION" as const,
      universal_attendance_status: "UNKNOWN" as const,
    }));

    const h = createHarness({
      loadCall: async () => ({
        attemptId: "att-repeat-1",
        systemPrompt: "System",
        openingLine: "Hello Mahesh ji, main ek AI assistant bol rahi hoon.",
        languageCode: "hi-IN",
        ttsSpeaker: "shubh_enhi_ads",
      }),
      speak: (_r, text, onPcm) => {
        spoken.push(text);
        onPcm(Buffer.alloc(3200), true);
        return { done: Promise.resolve(), cancel: vi.fn() };
      },
      chatStructured: chatMock,
    });

    await h.session.onMessage(makeStartFrame());
    // Unclear silence "..." -> handled deterministically without LLM call or greeting repeat
    h.emitStt({ type: "final", text: "..." });
    await vi.waitFor(() => expect(spoken.length).toBeGreaterThan(1));
    expect(chatMock).not.toHaveBeenCalled();
    expect(spoken.slice(1)).not.toContain("Hello Mahesh ji, main ek AI assistant bol rahi hoon.");

    const countBeforeRepeat = spoken.length;
    // Explicit repeat request -> allowed to repeat greeting
    h.emitStt({ type: "final", text: "Dobara boliye?" });
    await vi.waitFor(() => expect(chatMock).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(spoken.length).toBeGreaterThan(countBeforeRepeat));
    expect(spoken.at(-1)).toBe("Hello Mahesh ji, main ek AI assistant bol rahi hoon.");
  });

  it("17. resolves organizer identity dynamically and never exposes Super Admin or Organization Admin", () => {
    expect(
      resolveOrganizerIdentity({
        explicitOrganizerName: null,
        creatorDisplayName: "Super Admin",
        organizationName: "Organization Admin",
      })
    ).toEqual({ organizerName: null, source: "neutral_fallback" });

    expect(
      resolveOrganizerIdentity({
        explicitOrganizerName: "Prashant",
        creatorDisplayName: "Super Admin",
        organizationName: "BakBak Org",
      })
    ).toEqual({ organizerName: "Prashant", source: "explicit_organizer" });

    expect(
      resolveOrganizerIdentity({
        explicitOrganizerName: null,
        creatorDisplayName: "Platform Administrator",
        organizationName: "Sharma Family",
      })
    ).toEqual({ organizerName: "Sharma Family", source: "organization_name" });

    const neutralPrompt = buildUniversalSystemPrompt({
      eventContext: {
        eventName: "Prashant's 20th Birthday",
        organizerName: null,
        creatorName: "Super Admin",
        organizationName: null,
      },
    });
    expect(neutralPrompt).not.toContain("Organizer Name: Super Admin");
    expect(neutralPrompt).toContain("Main event organizer ki taraf se call kar raha hoon.");

    const neutralOpening = buildOpeningLine({
      context: {
        guestName: "Mahesh",
        hostName: "Super Admin",
        eventTitle: "Prashant's 20th Birthday",
        date: "2026-12-28",
        time: "7:00 PM",
        venue: "Taj Hotel",
      },
      userPrompt: null,
    });
    expect(neutralOpening).not.toContain("Super Admin");
    expect(neutralOpening).toContain("event organizer की ओर से");
  });

  it("18. includes all available event fields in prompt, marks missing fields safely, and prevents partial-transcript echo barge-in", async () => {
    const prompt = buildUniversalSystemPrompt({
      eventContext: {
        eventName: "Prashant's 20th Birthday",
        eventType: "birthday",
        organizerName: "Prashant",
        eventDate: "2026-12-28",
        startTime: "19:00",
        venueName: "Grand Hall",
        venueAddress: "MG Road",
        eventTheme: "Retro",
        dressCode: "Smart Casual",
        additionalEventDetails: "Dinner at 8 PM",
      },
    });
    expect(prompt).toContain("Grand Hall");
    expect(prompt).toContain("MG Road");
    expect(prompt).toContain("Retro");
    expect(prompt).toContain("Smart Casual");
    expect(prompt).toContain("Dinner at 8 PM");
    expect(prompt).toContain("माफ कीजिए जी, फिलहाल मेरे पास इसकी जानकारी उपलब्ध नहीं है।");

    const missingPrompt = buildUniversalSystemPrompt({
      eventContext: { eventName: "Custom Meetup" },
    });
    expect(missingPrompt).toContain("Venue Name: NOT PROVIDED (do not invent)");

    // Partial transcript echo with low RMS must NOT trigger barge-in
    const cancelMock = vi.fn();
    const pending: Array<() => void> = [];
    let calls = 0;
    const h = createHarness({
      bargeInGraceMs: 800,
      bargeInMinRms: 900,
      loadCall: async () => ({
        attemptId: "att-echo-1",
        systemPrompt: prompt,
        openingLine: "Namaste!",
        languageCode: "hi-IN",
        ttsSpeaker: "shubh_enhi_ads",
      }),
      speak: (_r, _t, onPcm) => {
        calls += 1;
        onPcm(Buffer.alloc(3200), true);
        if (calls === 1) return { done: Promise.resolve(), cancel: vi.fn() };
        return { done: new Promise<void>((res) => pending.push(res)), cancel: cancelMock };
      },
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
    });
    await h.session.onMessage(makeStartFrame());
    h.setNow(2000);
    h.emitStt({ type: "final", text: "Kab hai?" });
    await vi.waitFor(() => expect(calls).toBe(2));

    h.setNow(3500);
    await h.session.onMessage(makeMediaFrame(300)); // low-energy playback echo
    h.emitStt({ type: "partial", text: "Kya aap" });
    expect(cancelMock).not.toHaveBeenCalled();
    pending.shift()?.();
  });

  it("20. extracts Birthday Person Name from scriptTemplate, strips raw metadata from opening, and answers 'Kiska birthday hai?' directly without 153-char overwrite", async () => {
    const rawScript =
      "नमस्ते {{name}} जी! मैं {{host}} की ओर से बात करने वाला असिस्टेंट हूँ।\n\nEvent details — Birthday Person's Name: Prashant; Age Turning: 20; Theme: Casual; Dress Code: Casual; Special Instructions: Entry at 6:30";
    const meta = extractStructuredEventDetails({
      scriptTemplate: rawScript,
      eventName: "Birthday Party",
    });
    expect(meta).toEqual({
      birthdayPersonName: "Prashant",
      ageTurning: "20",
      organizerName: null,
      eventTheme: "Casual",
      dressCode: "Casual",
      specialInstructions: "Entry at 6:30",
      mainEntity: "Prashant",
      extraDetails: { ageTurning: "20" },
    });

    const opening = buildOpeningLine({
      context: {
        guestName: "Mahesh",
        hostName: "Super Admin",
        eventTitle: "Birthday Party",
        date: "2026-12-26",
        time: "11:07 AM",
        venue: "The Sharma House",
      },
      userPrompt: rawScript,
    });
    expect(opening).not.toContain("Birthday Person's Name");
    expect(opening).not.toContain("Super Admin");
    expect(opening).toContain("event organizer");

    const prompt = buildUniversalSystemPrompt({
      eventContext: {
        eventName: "Birthday Party",
        organizerName: null,
        creatorName: "Super Admin",
        venueName: "The Sharma House",
        invitationMessage: rawScript,
      },
    });
    expect(prompt).toContain("Birthday Person Name: Prashant");
    expect(prompt).toContain("Age Turning: 20");
    expect(prompt).toContain("Dress Code: Casual");

    // Asking "Kiska birthday hai?" must speak the direct answer ("Prashant ji ka birthday hai.")
    // and NOT be overwritten by invitationSummary!
    const spoken: string[] = [];
    let turn = 0;
    const h = createHarness({
      loadCall: async () => ({
        attemptId: "att-q-1",
        systemPrompt: prompt,
        openingLine: opening,
        invitationSummary: "Prashant जी का जन्मदिन समारोह है। यह 26 दिसंबर को The Sharma House में है।",
        languageCode: "hi-IN",
        ttsSpeaker: "shubh_enhi_ads",
      }),
      speak: (_r, text, onPcm) => {
        spoken.push(text);
        onPcm(Buffer.alloc(3200), true);
        return { done: Promise.resolve(), cancel: vi.fn() };
      },
      chatStructured: vi.fn(async () => {
        turn += 1;
        if (turn === 1) {
          return {
            response_text: "Prashant ji ka 20th birthday celebration hai.",
            intent: "EVENT_QUESTION",
            attendance_status: "UNKNOWN",
            attendee_count: null,
            requires_clarification: false,
            should_end_call: false,
            next_conversation_state: "EVENT_DETAILS",
            universal_attendance_status: "UNKNOWN",
          } satisfies StructuredVoiceReply;
        }
        return {
          response_text: "The Sharma House mein hai.",
          intent: "EVENT_QUESTION",
          attendance_status: "UNKNOWN",
          attendee_count: null,
          requires_clarification: false,
          should_end_call: false,
          next_conversation_state: "EVENT_DETAILS",
          universal_attendance_status: "UNKNOWN",
        } satisfies StructuredVoiceReply;
      }),
    });

    await h.session.onMessage(makeStartFrame());
    h.emitStt({ type: "final", text: "Kiska birthday hai?" });
    await vi.waitFor(() => expect(spoken.join(" ")).toContain("Prashant ji ka 20th birthday celebration hai."));
    expect(spoken.join(" ")).not.toContain("The Sharma House mein hai");

    h.emitStt({ type: "final", text: "Kahan hai?" });
    await vi.waitFor(() => expect(spoken.join(" ")).toContain("The Sharma House mein hai."));
  });

  it("19. blocks ATTENDANCE_QUESTION until complete invitation TTS playback finishes", async () => {
    const spoken: string[] = [];
    let turn = 0;
    const h = createHarness({
      loadCall: async () => ({
        attemptId: "att-inv-guard",
        systemPrompt: "System",
        openingLine: "Hello Mahesh ji, main event organizer ki taraf se call kar rahi hoon.",
        invitationSummary: "उन्होंने आपको Prashant's 20th Birthday के लिए आमंत्रित किया है। स्थान: Grand Hall।",
        languageCode: "hi-IN",
        ttsSpeaker: "shubh_enhi_ads",
      }),
      speak: (_r, text, onPcm) => {
        spoken.push(text);
        onPcm(Buffer.alloc(3200), true);
        return { done: Promise.resolve(), cancel: vi.fn() };
      },
      chatStructured: vi.fn(async () => {
        turn += 1;
        if (turn === 1) {
          // LLM prematurely jumps to ATTENDANCE_QUESTION without delivering invitation details
          return {
            response_text: "Kya aap aa payenge?",
            intent: "UNKNOWN",
            attendance_status: "UNKNOWN",
            attendee_count: null,
            requires_clarification: false,
            should_end_call: false,
            next_conversation_state: "ATTENDANCE_QUESTION",
            universal_attendance_status: "UNKNOWN",
          } satisfies StructuredVoiceReply;
        }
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
      }),
    });

    await h.session.onMessage(makeStartFrame());
    h.emitStt({ type: "final", text: "Haan boliye." });
    await vi.waitFor(() => expect(spoken.join(" ")).toContain("Prashant's 20th Birthday"));

    const firstTurnLog = h.logs.find((l) => l.message === "LLM request completed");
    expect(firstTurnLog?.fields?.validatedNextState).toBe("EVENT_INVITATION");
    expect(firstTurnLog?.fields?.transitionReason).toBe("BLOCKED_ATTENDANCE_UNTIL_INVITATION_DELIVERED");
    // Spoken audio must include the complete invitation summary, not just "Kya aap aa payenge?"
    expect(spoken.join(" ")).toContain("Grand Hall");
  });

  it("21. classifies 'हाँ बोलिए आगे।' as ACKNOWLEDGEMENT and never sets CONFIRMED even if LLM proposes YES", async () => {
    let turn = 0;
    const h = createHarness({
      loadCall: async () => ({
        attemptId: "att-ack-guard",
        systemPrompt: "System",
        openingLine:
          "Hello Mahesh ji. Main ek AI assistant bol raha hoon. Main event organizer ki taraf se Prashant ji ke birthday celebration ke liye aapko call kar raha hoon.",
        invitationSummary:
          "Prashant ji ka 20th birthday celebration hai. Ye 2026-12-26 ko 4:37 PM par The Sharma House mein organize kiya gaya hai. Kya aap is event mein aa payenge?",
        languageCode: "hi-IN",
        ttsSpeaker: "shubh_enhi_ads",
      }),
      chatStructured: vi.fn(async () => {
        turn += 1;
        // Simulate LLM mistakenly returning YES on "हाँ बोलिए आगे।"
        return {
          response_text: "Bahut dhanyavaad. Aapke saath kul kitne log aayenge?",
          intent: "RSVP_ACCEPT",
          attendance_status: "YES",
          attendee_count: null,
          requires_clarification: false,
          should_end_call: false,
          next_conversation_state: "GUEST_COUNT_QUESTION",
          universal_attendance_status: "COMING",
        } satisfies StructuredVoiceReply;
      }),
    });

    await h.session.onMessage(makeStartFrame());
    h.emitStt({ type: "final", text: "हाँ बोलिए आगे।" });
    await vi.waitFor(() => expect(turn).toBe(1));

    const log = h.logs.find((l) => l.message === "LLM request completed");
    expect(log?.fields?.recognizedIntent).toBe("ACKNOWLEDGEMENT");
    expect(log?.fields?.attendanceStatus).toBe("UNKNOWN");
    expect(log?.fields?.validatedNextState).toBe("EVENT_INVITATION");

    await h.session.end("CALLER_ENDED");
    expect(h.finish).toHaveBeenCalledWith(
      expect.objectContaining({
        rsvp: { status: "UNCLEAR", headcount: null },
      })
    );
  });

  it("22. fills campaign placeholders cleanly and runs full Mahesh/Aditya/Prashant 28th birthday flow with direct question answers", async () => {
    const campaignScript =
      "नमस्ते {{name}} जी! मैं {{host}} की ओर से बात करने वाला असिस्टेंट हूँ। यह {{date}} को {{time}} बजे, {{venue}} में होगी।\n\nEvent details — Birthday Person's Name: Prashant; Age Turning: 28; Theme: Casual";

    const prompt = buildUniversalSystemPrompt({
      eventContext: {
        eventName: "Birthday Party",
        eventType: "birthday_party",
        contactName: "Mahesh",
        organizerName: "Aditya",
        birthdayPersonName: "Prashant",
        ageTurning: "28",
        eventDate: "2026-12-26",
        startTime: "7:00 PM",
        venueName: "The Sharma House",
        eventTheme: "Casual",
        agentGender: "male",
      },
      campaignInstructions: campaignScript,
    });

    // Must NOT contain broken stripped placeholders like "मैं की ओर से" or raw "Event details —"
    expect(prompt).not.toContain("मैं की ओर से");
    expect(prompt).toContain("Aditya की ओर से");
    expect(prompt).toContain("The Sharma House");
    expect(prompt).toContain("Birthday Person Name: Prashant");
    expect(prompt).toContain("Age Turning: 28");

    const opening = buildGenderedOpeningAndPurpose({
      recipientName: "Mahesh",
      organizerName: "Aditya",
      category: "birthday_party",
      mainEntity: "Prashant",
      eventName: "Birthday Party",
      gender: "male",
    });
    expect(opening).toContain("Namaste Mahesh ji");
    expect(opening).toContain("Main ek AI assistant bol raha hoon");
    expect(opening).toContain("Aditya ji ki taraf se");

    const invitation = buildCompleteCategoryInvitation({
      category: "birthday_party",
      eventName: "Birthday Party",
      mainEntity: "Prashant",
      organizerName: "Aditya",
      eventDate: "2026-12-26",
      startTime: "7:00 PM",
      venueName: "The Sharma House",
      eventTheme: "Casual",
      extraDetails: { ageTurning: "28" },
    });
    expect(invitation).toContain("Prashant ji ka (28th) birthday celebration hai.");
    expect(invitation).toContain("2026-12-26");
    expect(invitation).toContain("7:00 PM");
    expect(invitation).toContain("The Sharma House");
    expect(invitation).toContain("Casual");
    expect(invitation).toContain("Aditya ji ki taraf se");

    const spoken: string[] = [];
    let turn = 0;
    const h = createHarness({
      loadCall: async () => ({
        attemptId: "att-latest-28",
        systemPrompt: prompt,
        openingLine: opening,
        invitationSummary: invitation,
        languageCode: "hi-IN",
        ttsSpeaker: "shubh_enhi_ads",
      }),
      speak: (_r, text, onPcm) => {
        spoken.push(text);
        onPcm(Buffer.alloc(3200), true);
        return { done: Promise.resolve(), cancel: vi.fn() };
      },
      chatStructured: vi.fn(async () => {
        turn += 1;
        if (turn === 1) {
          return {
            response_text: invitation,
            intent: "EVENT_QUESTION",
            attendance_status: "UNKNOWN",
            attendee_count: null,
            requires_clarification: false,
            should_end_call: false,
            next_conversation_state: "EVENT_INVITATION",
            universal_attendance_status: "UNKNOWN",
          } satisfies StructuredVoiceReply;
        }
        return {
          response_text: "Theme Casual hai aur venue The Sharma House hai.",
          intent: "EVENT_QUESTION",
          attendance_status: "UNKNOWN",
          attendee_count: null,
          requires_clarification: false,
          should_end_call: false,
          next_conversation_state: "EVENT_DETAILS",
          universal_attendance_status: "UNKNOWN",
        } satisfies StructuredVoiceReply;
      }),
    });

    await h.session.onMessage(makeStartFrame());
    h.emitStt({ type: "final", text: "Haan boliye." });
    await vi.waitFor(() => expect(spoken.join(" ")).toContain("Prashant ji ka (28th) birthday celebration hai."));

    h.emitStt({ type: "final", text: "Theme kya hai?" });
    await vi.waitFor(() => expect(spoken.join(" ")).toContain("Theme Casual hai"));
    expect(spoken.join(" ")).not.toContain("jaankari uplabdh nahi hai");
  });
});
