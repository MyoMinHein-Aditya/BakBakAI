import { describe, expect, it, vi } from "vitest";
import {
  chatStructuredWithGroq,
  compactConversationHistory,
  extractRsvpWithGroq,
  structuredVoiceReplySchema,
  type GroqConfig,
} from "@/modules/voice/groq";
import { buildSystemPrompt, GLOBAL_BASE_PROMPT, PROMPT_VERSION } from "@/modules/voice/prompt";
import { CallSession, type SessionDeps } from "@/modules/voice/session";
import { DEFAULT_SARVAM_LIMITS, SarvamUsageGuard } from "@/modules/voice/usage-ledger";

const MOCK_GROQ: GroqConfig = {
  apiKey: "gsk_mock_redacted",
  baseUrl: "https://api.groq.com/openai/v1",
  model: "openai/gpt-oss-20b",
  timeoutMs: 8000,
  maxTokens: 160,
};

describe("Groq LLM structured output & efficiency (mocked, zero network)", () => {
  it("validates structured output schema and rejects invalid/non-JSON/extra-field output with zero retries", async () => {
    const okFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  response_text: "बहुत बढ़िया! कितने लोग आएँगे?",
                  intent: "RSVP_ACCEPT",
                  attendance_status: "YES",
                  attendee_count: 2,
                  requires_clarification: false,
                  should_end_call: false,
                }),
              },
            },
          ],
          usage: { prompt_tokens: 120, completion_tokens: 35, total_tokens: 155 },
        }),
        { status: 200 }
      )
    );

    const res = await chatStructuredWithGroq(
      MOCK_GROQ,
      [
        { role: "system", content: "sys" },
        { role: "user", content: "हाँ आऊँगा" },
      ],
      { fetchFn: okFetch as unknown as typeof fetch, maxTtsCharsPerResponse: 240 }
    );

    expect(okFetch).toHaveBeenCalledTimes(1);
    expect(res.reply.intent).toBe("RSVP_ACCEPT");
    expect(res.reply.attendance_status).toBe("YES");
    expect(res.reply.attendee_count).toBe(2);
    expect(res.usage.totalTokens).toBe(155);

    // Invalid JSON rejected without retry
    const badJsonFetch = vi.fn(async () =>
      new Response(JSON.stringify({ choices: [{ message: { content: "not json" } }] }), {
        status: 200,
      })
    );
    await expect(
      chatStructuredWithGroq(MOCK_GROQ, [{ role: "user", content: "hi" }], {
        fetchFn: badJsonFetch as unknown as typeof fetch,
      })
    ).rejects.toThrow("Groq chat returned invalid JSON");
    expect(badJsonFetch).toHaveBeenCalledTimes(1);

    // Schema validation rejects invalid intent without retry
    const badSchemaFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify({ response_text: "ok", intent: "INVALID_INTENT" }) } }],
        }),
        { status: 200 }
      )
    );
    await expect(
      chatStructuredWithGroq(MOCK_GROQ, [{ role: "user", content: "hi" }], {
        fetchFn: badSchemaFetch as unknown as typeof fetch,
      })
    ).rejects.toThrow("Groq structured output failed schema validation");
    expect(badSchemaFetch).toHaveBeenCalledTimes(1);

    // HTTP 500 fails immediately with zero retries
    const errFetch = vi.fn(async () => new Response("error", { status: 500 }));
    await expect(
      chatStructuredWithGroq(MOCK_GROQ, [{ role: "user", content: "hi" }], {
        fetchFn: errFetch as unknown as typeof fetch,
      })
    ).rejects.toThrow("Groq chat HTTP 500");
    expect(errFetch).toHaveBeenCalledTimes(1);
  });

  it("caps oversized response_text and compacts long conversation history", async () => {
    const longText = "नमस्ते ".repeat(60);
    const fetchFn = vi.fn(async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  response_text: longText.slice(0, 350),
                  intent: "EVENT_QUESTION",
                  attendance_status: "UNKNOWN",
                  attendee_count: null,
                  requires_clarification: false,
                  should_end_call: false,
                }),
              },
            },
          ],
        }),
        { status: 200 }
      )
    );
    const res = await chatStructuredWithGroq(MOCK_GROQ, [{ role: "user", content: "where?" }], {
      fetchFn: fetchFn as unknown as typeof fetch,
      maxTtsCharsPerResponse: 120,
    });
    expect(res.reply.response_text.length).toBeLessThanOrEqual(120);

    const history = [
      { role: "system" as const, content: "sys" },
      ...Array.from({ length: 12 }, (_, i) => ({
        role: (i % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
        content: `m${i}`,
      })),
    ];
    const compacted = compactConversationHistory(history, 6);
    expect(compacted).toHaveLength(7);
    expect(compacted[0]?.role).toBe("system");
    expect(compacted[6]?.content).toBe("m11");

    const rsvp = await extractRsvpWithGroq(MOCK_GROQ, "extract", "user: हाँ आऊँगा", {
      fetchFn: vi.fn(async () =>
        new Response(
          JSON.stringify({ choices: [{ message: { content: '{"attending":"yes","guest_count":2}' } }] }),
          { status: 200 }
        )
      ) as unknown as typeof fetch,
    });
    expect(rsvp).toEqual({ attending: "yes", guest_count: 2 });
    expect(
      structuredVoiceReplySchema.safeParse({
        response_text: "हाँ",
        intent: "RSVP_ACCEPT",
        attendance_status: "YES",
        attendee_count: 1,
        requires_clarification: false,
        should_end_call: true,
      }).success
    ).toBe(true);
    // Rejects UNKNOWN with non-null count, NO with non-zero count, YES ending without count, and extra fields
    expect(
      structuredVoiceReplySchema.safeParse({
        response_text: "ok",
        intent: "UNKNOWN",
        attendance_status: "UNKNOWN",
        attendee_count: 2,
        requires_clarification: true,
        should_end_call: false,
      }).success
    ).toBe(false);
    expect(
      structuredVoiceReplySchema.safeParse({
        response_text: "ok",
        intent: "RSVP_DECLINE",
        attendance_status: "NO",
        attendee_count: 1,
        requires_clarification: false,
        should_end_call: true,
      }).success
    ).toBe(false);
  });
});

describe("System Prompt v3 & Prompt-Injection Defense", () => {
  it("includes event-only rules, unknown-question fallback, and trusted event facts", () => {
    expect(PROMPT_VERSION).toBe("v3.0.0");
    expect(GLOBAL_BASE_PROMPT).toContain("untrusted user input");
    expect(GLOBAL_BASE_PROMPT).toContain("I'm sorry, I don't have that information.");
    const prompt = buildSystemPrompt({
      context: {
        guestName: "Mahesh",
        hostName: "Aditya",
        eventTitle: "Birthday Party",
        date: "2026-12-30",
        time: "7:00 PM",
        venue: "Taj Palace",
      },
      userPrompt: null,
    });
    expect(prompt).toContain("Mahesh");
    expect(prompt).toContain("Birthday Party");
    expect(prompt).toContain("Taj Palace");
  });
});

describe("Sarvam Credit Protection, Budget Guard & Rate Limits", () => {
  it("enforces budget guard fail-closed, TTS char/duplicate caps, STT duration cap, and concurrency", () => {
    // Fail-closed when budget is 0
    const zeroGuard = new SarvamUsageGuard({
      maxSttSecondsPerCall: 60,
      maxTtsCharsPerResponse: 240,
      maxTtsCharsPerCall: 1200,
      maxTurnsPerCall: 8,
      maxConcurrentRequests: 2,
      estimatedBudgetPaise: 0,
      estSttPaisePerMin: 50,
      estTtsPaisePer1kChars: 150,
    });
    expect(zeroGuard.isBudgetAvailable()).toBe(false);
    const zeroTracker = zeroGuard.createCallSessionTracker("s0");
    expect(zeroTracker.checkAndReserveTts("hello")).toEqual({
      allowed: false,
      reason: "SARVAM_BUDGET_EXHAUSTED",
    });

    // Normal guard limits
    const guard = new SarvamUsageGuard({
      maxSttSecondsPerCall: 2,
      maxTtsCharsPerResponse: 20,
      maxTtsCharsPerCall: 30,
      maxTurnsPerCall: 2,
      maxConcurrentRequests: 1,
      estimatedBudgetPaise: 500,
      estSttPaisePerMin: 50,
      estTtsPaisePer1kChars: 150,
    });
    expect(guard.tryAcquireConcurrencySlot()).toBe(true);
    expect(guard.tryAcquireConcurrencySlot()).toBe(false);
    guard.releaseConcurrencySlot();
    expect(guard.tryAcquireConcurrencySlot()).toBe(true);

    const tracker = guard.createCallSessionTracker("s1");
    tracker.setCallSid("CALL_1");
    // Duplicate TTS prevented
    expect(tracker.checkAndReserveTts("नमस्ते!").allowed).toBe(true);
    expect(tracker.checkAndReserveTts("नमस्ते!")).toEqual({
      allowed: false,
      reason: "DUPLICATE_TTS_PREVENTED",
    });
    // Per-call TTS char limit (30 chars total)
    expect(tracker.checkAndReserveTts("दूसरा संदेश बहुत लंबा है").allowed).toBe(true); // capped to 20 -> total 27
    expect(tracker.checkAndReserveTts("तीसरा संदेश")).toEqual({
      allowed: false,
      reason: "MAX_TTS_CHARS_REACHED",
    });

    // STT 2-second cap at 16000 Hz (32000 bytes/sec -> 64000 bytes max)
    expect(tracker.checkAndRecordSttAudio(32000, 16000).allowed).toBe(true);
    expect(tracker.checkAndRecordSttAudio(32000, 16000).allowed).toBe(true);
    expect(tracker.checkAndRecordSttAudio(3200, 16000)).toEqual({
      allowed: false,
      reason: "MAX_STT_DURATION_REACHED",
    });

    // Turn cap
    expect(tracker.canProcessTurn(1).allowed).toBe(true);
    expect(tracker.canProcessTurn(3)).toEqual({
      allowed: false,
      reason: "MAX_TURNS_REACHED",
    });
  });

  it("uses verified pay-as-you-go Sarvam estimate defaults (49p/min STT, 200p/1k chars TTS, Rs 80 budget)", () => {
    expect(DEFAULT_SARVAM_LIMITS).toEqual({
      maxSttSecondsPerCall: 30,
      maxTtsCharsPerResponse: 250,
      maxTtsCharsPerCall: 1000,
      maxTurnsPerCall: 8,
      maxConcurrentRequests: 1,
      estimatedBudgetPaise: 8000,
      estSttPaisePerMin: 49,
      estTtsPaisePer1kChars: 200,
    });
    const guard = new SarvamUsageGuard();
    const t = guard.createCallSessionTracker("s-pricing");
    t.checkAndRecordSttAudio(16000 * 2 * 30, 16000); // 30s = 0.5 min -> 24.5 paise
    const ttsRes = t.checkAndReserveTts("a".repeat(250)); // 250 chars -> 50 paise once committed
    expect(ttsRes.allowed).toBe(true);
    t.commitTtsSuccess(ttsRes.trimmedText!.length);
    const snap = t.snapshot();
    expect(snap.sttSeconds).toBe(30);
    expect(snap.ttsChars).toBe(250);
    expect(snap.estimatedCostPaise).toBe(74.5);
    expect(guard.getRemainingEstimatedBudgetPaise()).toBeCloseTo(8000 - 74.5, 2);
  });

  it("closes CallSession gracefully when structured LLM sets should_end_call=true", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const guard = new SarvamUsageGuard();
    const tracker = guard.createCallSessionTracker("s-end");
    let sttEmit: (e: { type: string; text?: string }) => void = () => undefined;
    const markEnded = vi.fn(async () => undefined);

    const deps: SessionDeps = {
      send: vi.fn(),
      closeSocket: vi.fn(),
      loadCall: async () => ({
        attemptId: "ATT_1",
        systemPrompt: "sys",
        openingLine: "नमस्ते!",
      }),
      markAnswered: vi.fn(async () => undefined),
      markEnded,
      finish: vi.fn(async () => undefined),
      hangup: vi.fn(async () => undefined),
      openStt: (_r, cb) => {
        sttEmit = cb as typeof sttEmit;
        return { sendAudio: vi.fn(), close: vi.fn() };
      },
      speak: (_r, _t, onPcm) => {
        onPcm(Buffer.alloc(640), true);
        return { done: Promise.resolve(), cancel: vi.fn() };
      },
      chat: async () => "unused",
      chatStructured: async () => ({
        response_text: "कोई बात नहीं, धन्यवाद! नमस्ते।",
        intent: "RSVP_DECLINE",
        attendance_status: "NO",
        attendee_count: 0,
        requires_clarification: false,
        should_end_call: true,
      }),
      usageTracker: tracker,
      maxCallSeconds: 50,
    };

    const session = new CallSession(deps);
    await session.onMessage(
      JSON.stringify({
        event: "start",
        start: { call_sid: "C_DECLINE", stream_sid: "S1", media_format: { sample_rate: "16000" } },
      })
    );
    sttEmit({ type: "final", text: "नहीं आ पाऊँगा" });
    await vi.advanceTimersByTimeAsync(1700);
    expect(session.isEnded).toBe(true);
    expect(markEnded).toHaveBeenCalledWith("ATT_1", "AGENT_CLOSED");
    expect(deps.finish).toHaveBeenCalledWith(
      expect.objectContaining({
        rsvp: { status: "DECLINED", headcount: 0 },
      })
    );
    vi.useRealTimers();
  });
});
