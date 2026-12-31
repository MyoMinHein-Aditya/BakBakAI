import { describe, expect, it, vi } from "vitest";
import { chatStructuredWithGroq, GroqApiError } from "@/modules/voice/groq";
import { GroqLLMAdapter } from "@/modules/voice/providers/groq-llm.adapter";
import { NormalizedProviderError, type NormalizedSttEvent } from "@/modules/voice/providers/contracts";
import {
  CallSession,
  FALLBACK_LLM_LINE,
  MAX_CONSECUTIVE_LLM_FAILURES,
  type SessionDeps,
} from "@/modules/voice/session";

const GROQ_CFG = {
  apiKey: "gsk_test_secret_123",
  baseUrl: "https://api.groq.com/openai/v1",
  model: "openai/gpt-oss-20b",
  timeoutMs: 5000,
  maxTokens: 160,
};

function makeSessionHarness(overrides: Partial<SessionDeps> = {}) {
  let nowVal = 1000;
  let sttCb: ((ev: NormalizedSttEvent) => void) | null = null;
  const sentFrames: string[] = [];
  const spokenTexts: string[] = [];
  const endedReasons: string[] = [];
  const ttsCancel = vi.fn();

  const deps: SessionDeps = {
    send: (t) => sentFrames.push(t),
    closeSocket: vi.fn(),
    loadCall: async () => ({
      attemptId: "att-1",
      systemPrompt: "You are BakBak.ai assistant.",
      openingLine: "Namaste, main BakBak AI se bol raha hoon.",
      languageCode: "hi-IN",
      ttsSpeaker: "shubh_enhi_ads",
    }),
    markAnswered: vi.fn(async () => undefined),
    markEnded: vi.fn(async () => undefined),
    finish: vi.fn(async () => undefined),
    hangup: vi.fn(async () => undefined),
    openStt: (_rate, cb) => {
      sttCb = cb;
      return { sendAudio: vi.fn(), close: vi.fn() };
    },
    speak: (_rate, text, onPcm) => {
      spokenTexts.push(text);
      onPcm(Buffer.alloc(320), true);
      return { done: Promise.resolve(), cancel: ttsCancel };
    },
    chat: vi.fn(async () => "Theek hai, dhanyavaad!"),
    maxCallSeconds: 50,
    guestSpeaksFirst: false,
    greetingDelayMs: 0,
    bargeInGraceMs: 800,
    now: () => nowVal,
    ...overrides,
  };

  const origMarkEnded = deps.markEnded;
  deps.markEnded = async (id, reason) => {
    endedReasons.push(reason);
    await origMarkEnded(id, reason);
  };

  const session = new CallSession(deps);
  return {
    session,
    sentFrames,
    spokenTexts,
    endedReasons,
    ttsCancel,
    setNow: (v: number) => {
      nowVal = v;
    },
    advanceNow: (delta: number) => {
      nowVal += delta;
    },
    emitStt: (ev: NormalizedSttEvent) => sttCb?.(ev),
    startCall: async () => {
      await session.onMessage(
        JSON.stringify({
          event: "start",
          stream_sid: "stream_1",
          start: { call_sid: "CALL_1", media_format: { sample_rate: 16000 } },
        })
      );
    },
  };
}

describe("Groq HTTP 400 Root Cause Fix & Adapter", () => {
  it("1. sends reasoning_effort=low, effective max_tokens >= 512, and sanitized messages for openai/gpt-oss-20b", async () => {
    let capturedBody: Record<string, unknown> | null = null;
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  response_text: "Ji zaroor, aap kitne log aayenge?",
                  intent: "RSVP_ACCEPT",
                  attendance_status: "YES",
                  attendee_count: null,
                  requires_clarification: true,
                  should_end_call: false,
                }),
              },
            },
          ],
          usage: { prompt_tokens: 120, completion_tokens: 30, total_tokens: 150 },
        }),
        { status: 200 }
      );
    });

    const result = await chatStructuredWithGroq(
      GROQ_CFG,
      [
        { role: "system", content: "System prompt" },
        { role: "user", content: "   " }, // empty message must be stripped
        { role: "user", content: "Haan main aaunga" },
      ],
      { fetchFn: fetchMock as unknown as typeof fetch }
    );

    expect(capturedBody).toMatchObject({
      model: "openai/gpt-oss-20b",
      max_tokens: 512,
      reasoning_effort: "low",
      response_format: { type: "json_object" },
    });
    expect((capturedBody as unknown as { messages: Array<{ content: string }> }).messages).toHaveLength(2);
    expect(result.reply.intent).toBe("RSVP_ACCEPT");
  });

  it("2. rejects malformed Groq JSON / schema drift with retryable=false", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ choices: [{ message: { content: "{not-json" } }] }), {
        status: 200,
      })
    );
    const adapter = new GroqLLMAdapter(GROQ_CFG, fetchMock as unknown as typeof fetch);
    await expect(
      adapter.generateStructuredReply({
        messages: [
          { role: "system", content: "sys" },
          { role: "user", content: "hello" },
        ],
        correlationId: "corr-1",
      })
    ).rejects.toMatchObject({
      name: "NormalizedProviderError",
      details: expect.objectContaining({ retryable: false }),
    });
  });

  it("3. parses Groq HTTP 400 error code cleanly and sets retryable=false", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          error: {
            message: "Failed to validate JSON. Please adjust your prompt.",
            type: "invalid_request_error",
            code: "json_validate_failed",
          },
        }),
        { status: 400 }
      )
    );

    await expect(
      chatStructuredWithGroq(
        GROQ_CFG,
        [
          { role: "system", content: "sys" },
          { role: "user", content: "hello" },
        ],
        { correlationId: "corr-400", fetchFn: fetchMock as unknown as typeof fetch }
      )
    ).rejects.toMatchObject({
      name: "GroqApiError",
      status: 400,
      providerCode: "json_validate_failed",
      retryable: false,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("CallSession LLM Resilience, Barge-in & Greeting Timing", () => {
  it("4. retries a transient LLM failure once and succeeds without fallback", async () => {
    let calls = 0;
    const h = makeSessionHarness({
      chatStructured: vi.fn(async () => {
        calls += 1;
        if (calls === 1) {
          throw new NormalizedProviderError({
            provider: "groq",
            capability: "llm",
            code: "GROQ_503",
            message: "HTTP 503",
            retryable: true,
          });
        }
        return {
          response_text: "Bahut badhiya, kitne log aayenge?",
          intent: "RSVP_ACCEPT" as const,
          attendance_status: "YES" as const,
          attendee_count: null,
          requires_clarification: true,
          should_end_call: false,
        };
      }),
    });

    await h.startCall();
    h.emitStt({ type: "final", text: "Haan main aaunga" });
    await vi.waitFor(() => expect(calls).toBe(2));
    expect(h.spokenTexts).toContain("Bahut badhiya, kitne log aayenge?");
    expect(h.spokenTexts).not.toContain(FALLBACK_LLM_LINE);
    expect(h.session.isEnded).toBe(false);
  });

  it("5 & 6. speaks fallback on HTTP 400 without retrying, preserves state, and continues conversation", async () => {
    let calls = 0;
    const chatStructured = vi.fn(async () => {
      calls += 1;
      if (calls === 1) {
        throw new GroqApiError({
          status: 400,
          providerCode: "json_validate_failed",
          message: "HTTP 400",
          retryable: false,
        });
      }
      return {
        response_text: "Dhanyavaad, maine 2 logon ke liye confirm kar diya hai.",
        intent: "RSVP_ACCEPT" as const,
        attendance_status: "YES" as const,
        attendee_count: 2,
        requires_clarification: false,
        should_end_call: false,
      };
    });

    const h = makeSessionHarness({ chatStructured });
    await h.startCall();

    h.emitStt({ type: "final", text: "Hello" });
    await vi.waitFor(() => expect(h.spokenTexts.join(" ")).toContain(FALLBACK_LLM_LINE));
    expect(calls).toBe(1); // zero retries for HTTP 400
    expect(h.session.isEnded).toBe(false);

    h.emitStt({ type: "final", text: "Haan hum 2 log aayenge" });
    await vi.waitFor(() =>
      expect(h.spokenTexts).toContain("Dhanyavaad, maine 2 logon ke liye confirm kar diya hai.")
    );
    expect(h.session.isEnded).toBe(false);
  });

  it("7. honors configurable greeting delay and records latency measurements", async () => {
    const h = makeSessionHarness({ greetingDelayMs: 30 });
    await h.startCall();
    expect(h.session.metrics.connectedToGreetingScheduledMs).not.toBeNull();
    expect(h.session.metrics.greetingScheduledToFirstAudioMs).not.toBeNull();

    h.advanceNow(250);
    h.emitStt({ type: "final", text: "Haan ji" });
    await vi.waitFor(() => expect(h.session.metrics.llmLatencyMs.length).toBe(1));
    expect(h.session.metrics.firstGuestTranscriptMs).toBe(250);
    expect(h.session.metrics.llmToFirstAudioMs.length).toBe(1);
  });

  it("8 & 9. prevents false barge-in during opening/grace period and handles genuine barge-in after grace", async () => {
    const resolvers: Array<() => void> = [];
    const speak = vi.fn((_rate, text, onPcm) => {
      onPcm(Buffer.alloc(320), true);
      if (text.includes("Namaste") || text.includes("Theek")) {
        return {
          done: new Promise<void>((res) => {
            resolvers.push(res);
          }),
          cancel: vi.fn(),
        };
      }
      return { done: Promise.resolve(), cancel: vi.fn() };
    });

    const h = makeSessionHarness({ speak, bargeInGraceMs: 800 });
    const startPromise = h.startCall();
    await vi.waitFor(() => expect(speak).toHaveBeenCalledTimes(1));

    // False barge-in during opening greeting must be ignored
    h.emitStt({ type: "speech_start" });
    expect(h.sentFrames.some((f) => f.includes('"clear"'))).toBe(false);

    // Finish opening greeting
    resolvers.shift()?.();
    await startPromise;

    // Next turn TTS starts at t=1000
    h.setNow(1000);
    const turnPromise = (async () => {
      h.emitStt({ type: "final", text: "Acha" });
    })();
    await vi.waitFor(() => expect(speak).toHaveBeenCalledTimes(2));

    // Within grace (t=1200 -> 200ms < 800ms): ignored
    h.setNow(1200);
    h.emitStt({ type: "speech_start" });
    expect(h.sentFrames.some((f) => f.includes('"clear"'))).toBe(false);

    // After grace (t=2000 -> 1000ms >= 800ms): genuine barge-in clears playback
    h.setNow(2000);
    h.emitStt({ type: "speech_start" });
    expect(h.sentFrames.some((f) => f.includes('"clear"'))).toBe(true);
    resolvers.shift()?.();
    await turnPromise;
  });

  it("10. terminates call only after MAX_CONSECUTIVE_LLM_FAILURES consecutive failures", async () => {
    const h = makeSessionHarness({
      chatStructured: vi.fn(async () => {
        throw new GroqApiError({
          status: 400,
          providerCode: "bad_request",
          message: "HTTP 400",
          retryable: false,
        });
      }),
    });

    await h.startCall();
    for (let i = 1; i < MAX_CONSECUTIVE_LLM_FAILURES; i += 1) {
      h.emitStt({ type: "final", text: `Turn ${i}` });
      await vi.waitFor(() => expect(h.spokenTexts.length).toBe(1 + i * 2));
      expect(h.session.isEnded).toBe(false);
    }

    h.emitStt({ type: "final", text: `Turn ${MAX_CONSECUTIVE_LLM_FAILURES}` });
    await vi.waitFor(() => expect(h.session.isEnded).toBe(true));
    expect(h.endedReasons).toContain("BRIDGE_ERROR");
  });
});
