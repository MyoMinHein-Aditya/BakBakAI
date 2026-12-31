import { describe, expect, it, vi } from "vitest";
import { CallContextCache, type RedisCacheClient } from "@/modules/voice/context-cache";
import { CallLatencyTracker, computeLatencyPercentile } from "@/modules/voice/latency";
import {
  chatStructuredStreamWithSarvam,
  extractIncrementalResponseText,
  type SarvamConfig,
} from "@/modules/voice/sarvam";
import { CallSession, type CallRecord } from "@/modules/voice/session";
import type { NormalizedSttEvent } from "@/modules/voice/providers/contracts";

const MOCK_SARVAM_CFG: SarvamConfig = {
  apiKey: "sk_test_mock_only",
  baseUrl: "https://api.sarvam.ai",
  sttModel: "saaras:v4",
  ttsModel: "bulbul:v4-flash",
  ttsSpeaker: "shubh_enhi_ads",
  llmModel: "sarvam-105b",
};

function makeInMemoryRedis(): RedisCacheClient {
  const store = new Map<string, string>();
  return {
    async get(key) {
      return store.get(key) ?? null;
    },
    async set(key, value) {
      store.set(key, value);
      return "OK";
    },
  };
}

describe("Voice Latency Optimization & Fast Retrieval", () => {
  it("1. computes 12-stage latency breakdown and P50/P95/P99 metrics accurately", () => {
    const tracker = new CallLatencyTracker();
    tracker.recordContextRetrieval("redis_cache", 100, 108);

    const t1 = tracker.startTurn(1, {
      speechEndDetectedAt: 1000,
      exotelAudioReceivedAt: 1005,
      sttRequestStartedAt: 1010,
      finalTranscriptReceivedAt: 1450,
      contextRetrievalStartedAt: 100,
      contextRetrievalCompletedAt: 108,
      llmRequestStartedAt: 1452,
      firstLlmTokenAt: 1620,
      firstSentenceGeneratedAt: 1750,
      ttsRequestStartedAt: 1752,
      firstTtsChunkAt: 1910,
      firstAudioSentToExotelAt: 1915,
      playbackStartedAt: 1920,
    });
    const b1 = tracker.getTurnBreakdown(t1);
    expect(b1.contextRetrievalMs).toBe(8);
    expect(b1.llmTimeToFirstTokenMs).toBe(168);
    expect(b1.llmFirstSentenceMs).toBe(298);
    expect(b1.ttsTimeToFirstAudioMs).toBe(158);
    expect(b1.speechEndToFirstAudioMs).toBe(915);
    expect(b1.transcriptToFirstAudioMs).toBe(465);

    const t2 = tracker.startTurn(2, {
      speechEndDetectedAt: 5000,
      finalTranscriptReceivedAt: 5450,
      llmRequestStartedAt: 5452,
      firstLlmTokenAt: 5600,
      firstSentenceGeneratedAt: 5720,
      ttsRequestStartedAt: 5722,
      firstTtsChunkAt: 5870,
      firstAudioSentToExotelAt: 5875,
    });
    expect(tracker.getTurnBreakdown(t2).speechEndToFirstAudioMs).toBe(875);

    const summary = tracker.summarize();
    expect(summary.contextSource).toBe("redis_cache");
    expect(summary.contextRetrievalMs).toBe(8);
    expect(summary.turnsMeasured).toBe(2);
    expect(summary.speechEndToFirstAudioMs.p50).toBe(875);
    expect(summary.speechEndToFirstAudioMs.p95).toBe(915);
    expect(computeLatencyPercentile([10, 20, 30, 40, 50], 95)).toBe(50);
  });

  it("2. Redis CallContextCache retrieves context in < 50ms, enforces tenant isolation, and invalidates stale events", async () => {
    const redis = makeInMemoryRedis();
    const cache = new CallContextCache(() => redis, 250);
    const sampleRecord: CallRecord = {
      attemptId: "att-cache-1",
      systemPrompt: "System",
      openingLine: "Hello Mahesh ji",
      invitationSummary: "Prashant ji ka 28th birthday celebration hai.",
    };

    const ok = await cache.setCallContext({
      callSid: "sid-cache-1",
      eventId: "evt-1",
      campaignId: "camp-1",
      organizationId: "org-1",
      version: "1000:2000",
      record: sampleRecord,
    });
    expect(ok).toBe(true);

    const t0 = performance.now();
    const hit = await cache.getCallContext("sid-cache-1", {
      eventId: "evt-1",
      organizationId: "org-1",
    });
    const elapsedMs = performance.now() - t0;
    expect(hit?.record.attemptId).toBe("att-cache-1");
    expect(elapsedMs).toBeLessThan(50);

    // Cross-organization / cross-event isolation: must return null
    expect(
      await cache.getCallContext("sid-cache-1", { eventId: "evt-other", organizationId: "org-1" })
    ).toBeNull();
    expect(
      await cache.getCallContext("sid-cache-1", { eventId: "evt-1", organizationId: "org-other" })
    ).toBeNull();

    // Event invalidation bumps version and rejects stale cached context
    await cache.invalidateEvent("evt-1", "9999");
    expect(await cache.getCallContext("sid-cache-1")).toBeNull();
  });

  it("3. incrementally extracts spoken sentences from Sarvam SSE stream before full JSON completes", async () => {
    const partial =
      '{"responseText":"Prashant ji ka 28th birthday celebration hai. Ye 26 December ko';
    expect(extractIncrementalResponseText(partial)).toBe(
      "Prashant ji ka 28th birthday celebration hai. Ye 26 December ko"
    );

    const encoder = new TextEncoder();
    const sseChunks = [
      'data: {"choices":[{"delta":{"content":"{\\"responseText\\":\\"Prashant ji ka 28th birthday celebration hai. "}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"Ye The Sharma House mein hai.\\",\\"intent\\":\\"EVENT_QUESTION\\",\\"attendanceStatus\\":\\"UNKNOWN\\",\\"guestCount\\":null,\\"nextConversationState\\":\\"EVENT_INVITATION\\",\\"shouldHangup\\":false}"}}],"usage":{"prompt_tokens":120,"completion_tokens":45,"total_tokens":165}}\n\n',
      "data: [DONE]\n\n",
    ];
    const stream = new ReadableStream({
      start(controller) {
        for (const c of sseChunks) controller.enqueue(encoder.encode(c));
        controller.close();
      },
    });
    const fetchMock = vi.fn(async () => new Response(stream, {
      status: 200,
      headers: { "content-type": "text/event-stream" },
    }));

    let firstTokenSeen = false;
    const sentences: string[] = [];
    const res = await chatStructuredStreamWithSarvam(
      MOCK_SARVAM_CFG,
      [{ role: "user", content: "Haan boliye" }],
      {
        fetchFn: fetchMock as unknown as typeof fetch,
        onFirstToken: () => {
          firstTokenSeen = true;
        },
        onSentence: (s) => sentences.push(s),
      }
    );

    expect(firstTokenSeen).toBe(true);
    expect(sentences).toEqual(["Prashant ji ka 28th birthday celebration hai."]);
    expect(res.reply.response_text).toContain("Prashant ji ka 28th birthday celebration hai.");
    expect(res.usage.totalTokens).toBe(165);
  });

  it("4. CallSession benchmarks cached context retrieval (< 50ms) and streaming turn latency without duplicate audio", async () => {
    let sttCb: (ev: NormalizedSttEvent) => void = () => undefined;
    const spoken: string[] = [];
    const session = new CallSession({
      send: vi.fn(),
      closeSocket: vi.fn(),
      loadCall: async () => ({
        attemptId: "att-bench-1",
        systemPrompt: "System",
        openingLine: "Hello Mahesh ji. Main ek AI assistant bol raha hoon.",
        invitationSummary: "Prashant ji ka birthday hai. Kya aap aa payenge?",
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
        spoken.push(text);
        onPcm(Buffer.alloc(3200), true);
        return { done: Promise.resolve(), cancel: vi.fn() };
      },
      chat: async () => "OK",
      chatStructuredStream: async (_msgs, opts) => {
        opts?.onFirstToken?.();
        opts?.onSentence?.("Prashant ji ka birthday hai.");
        return {
          response_text: "Prashant ji ka birthday hai. Kya aap aa payenge?",
          intent: "EVENT_QUESTION",
          attendance_status: "UNKNOWN",
          attendee_count: null,
          requires_clarification: false,
          should_end_call: false,
          next_conversation_state: "EVENT_INVITATION",
          universal_attendance_status: "UNKNOWN",
          streamedSentences: ["Prashant ji ka birthday hai."],
        };
      },
      maxCallSeconds: 60,
      guestSpeaksFirst: false,
      greetingDelayMs: 0,
    });

    await session.onMessage(
      JSON.stringify({
        event: "start",
        stream_sid: "s-bench",
        start: { stream_sid: "s-bench", call_sid: "c-bench", media_format: { sample_rate: "16000" } },
      })
    );
    sttCb({ type: "final", text: "Haan boliye." });
    await vi.waitFor(() => expect(spoken.join(" ")).toContain("Kya aap aa payenge?"));

    const summary = session.latency.summarize();
    expect(summary.turnsMeasured).toBe(1);
    expect(summary.contextRetrievalMs).toBeLessThan(50);
    expect(summary.llmTimeToFirstTokenMs.p50).toBeLessThan(50);
    expect(spoken.filter((s) => s === "Prashant ji ka birthday hai.")).toHaveLength(1);
  });
});
