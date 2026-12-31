import { describe, expect, it, vi } from "vitest";
import { FailoverLLMOrchestrator } from "@/modules/voice/providers/failover-llm";
import { GroqLLMAdapter } from "@/modules/voice/providers/groq-llm.adapter";
import { SarvamLLMAdapter } from "@/modules/voice/providers/sarvam-llm.adapter";
import type { ChatMessage } from "@/modules/voice/providers/contracts";
import { CallSession, FALLBACK_LLM_LINE, type SessionDeps } from "@/modules/voice/session";

const GROQ_CFG = {
  apiKey: "gsk_test",
  baseUrl: "https://api.groq.com/openai/v1",
  model: "openai/gpt-oss-20b",
  timeoutMs: 5000,
  maxTokens: 512,
};

const SARVAM_CFG = {
  apiKey: "sk_test",
  baseUrl: "https://api.sarvam.ai",
  sttModel: "saaras:v4",
  ttsModel: "bulbul:v4-flash",
  ttsSpeaker: "shubh_enhi_ads",
  llmModel: "sarvam-105b-conversations",
};

const BASE_MESSAGES: ChatMessage[] = [
  { role: "system", content: "You are BakBak.ai assistant." },
  { role: "user", content: "Haan main aaunga" },
];

function okJson(responseText: string) {
  return new Response(
    JSON.stringify({
      choices: [
        {
          message: {
            content: JSON.stringify({
              response_text: responseText,
              intent: "RSVP_ACCEPT",
              attendance_status: "YES",
              attendee_count: 2,
              requires_clarification: false,
              should_end_call: false,
            }),
          },
        },
      ],
      usage: { prompt_tokens: 50, completion_tokens: 20, total_tokens: 70 },
    }),
    { status: 200 }
  );
}

describe("Groq Primary + Sarvam LLM Sequential Failover", () => {
  it("1. Groq success — Sarvam is NOT called", async () => {
    const groqFetch = vi.fn(async () => okJson("Groq reply"));
    const sarvamFetch = vi.fn(async () => okJson("Sarvam reply"));

    const orchestrator = new FailoverLLMOrchestrator(
      new GroqLLMAdapter(GROQ_CFG, groqFetch as unknown as typeof fetch),
      new SarvamLLMAdapter(SARVAM_CFG, sarvamFetch as unknown as typeof fetch)
    );

    const res = await orchestrator.generateResponse(BASE_MESSAGES, { correlationId: "c-1" });
    expect(res.provider).toBe("groq");
    expect(res.reply.response_text).toBe("Groq reply");
    expect(groqFetch).toHaveBeenCalledTimes(1);
    expect(sarvamFetch).not.toHaveBeenCalled();
  });

  it("2. Groq HTTP 400 — does NOT retry Groq and fails over to Sarvam", async () => {
    const groqFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({ error: { code: "json_validate_failed", message: "Bad JSON" } }),
        { status: 400 }
      )
    );
    const sarvamFetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const headers = init?.headers as Record<string, string>;
      expect(headers["api-subscription-key"]).toBe("sk_test");
      return okJson("Sarvam fallback after 400");
    });

    const orchestrator = new FailoverLLMOrchestrator(
      new GroqLLMAdapter(GROQ_CFG, groqFetch as unknown as typeof fetch),
      new SarvamLLMAdapter(SARVAM_CFG, sarvamFetch as unknown as typeof fetch)
    );

    const res = await orchestrator.generateResponse(BASE_MESSAGES, { correlationId: "c-400" });
    expect(groqFetch).toHaveBeenCalledTimes(1);
    expect(sarvamFetch).toHaveBeenCalledTimes(1);
    expect(res.provider).toBe("sarvam");
    expect(res.reply.response_text).toBe("Sarvam fallback after 400");
  });

  it("3. Groq HTTP 429 — bounded retry then Sarvam fallback", async () => {
    const groqFetch = vi.fn(async () => new Response("rate limit", { status: 429 }));
    const sarvamFetch = vi.fn(async () => okJson("Sarvam after 429"));

    const orchestrator = new FailoverLLMOrchestrator(
      new GroqLLMAdapter(GROQ_CFG, groqFetch as unknown as typeof fetch),
      new SarvamLLMAdapter(SARVAM_CFG, sarvamFetch as unknown as typeof fetch)
    );

    const res = await orchestrator.generateResponse(BASE_MESSAGES, { correlationId: "c-429" });
    expect(groqFetch).toHaveBeenCalledTimes(2); // 1 primary + 1 transient retry
    expect(sarvamFetch).toHaveBeenCalledTimes(1);
    expect(res.provider).toBe("sarvam");
  });

  it("4. Groq HTTP 500 — bounded retry then Sarvam fallback", async () => {
    const groqFetch = vi.fn(async () => new Response("server err", { status: 500 }));
    const sarvamFetch = vi.fn(async () => okJson("Sarvam after 500"));

    const orchestrator = new FailoverLLMOrchestrator(
      new GroqLLMAdapter(GROQ_CFG, groqFetch as unknown as typeof fetch),
      new SarvamLLMAdapter(SARVAM_CFG, sarvamFetch as unknown as typeof fetch)
    );

    const res = await orchestrator.generateResponse(BASE_MESSAGES, { correlationId: "c-500" });
    expect(groqFetch).toHaveBeenCalledTimes(2);
    expect(sarvamFetch).toHaveBeenCalledTimes(1);
    expect(res.provider).toBe("sarvam");
  });

  it("5. Groq network timeout — Sarvam fallback", async () => {
    const groqFetch = vi.fn(async () => {
      const err = new Error("timed out");
      err.name = "TimeoutError";
      throw err;
    });
    const sarvamFetch = vi.fn(async () => okJson("Sarvam after timeout"));

    const orchestrator = new FailoverLLMOrchestrator(
      new GroqLLMAdapter(GROQ_CFG, groqFetch as unknown as typeof fetch),
      new SarvamLLMAdapter(SARVAM_CFG, sarvamFetch as unknown as typeof fetch)
    );

    const res = await orchestrator.generateResponse(BASE_MESSAGES, { correlationId: "c-to" });
    expect(sarvamFetch).toHaveBeenCalledTimes(1);
    expect(res.provider).toBe("sarvam");
  });

  it("6, 8 & 9. Sarvam success continues conversation with no duplicate assistant messages and full history preserved", async () => {
    let turn = 0;
    const groqFetch = vi.fn(async () => {
      turn += 1;
      if (turn === 1) {
        return new Response(JSON.stringify({ error: { message: "bad" } }), { status: 400 });
      }
      return okJson("Groq turn 2 reply");
    });
    const sarvamFetch = vi.fn(async () => okJson("Sarvam turn 1 reply"));

    const orchestrator = new FailoverLLMOrchestrator(
      new GroqLLMAdapter(GROQ_CFG, groqFetch as unknown as typeof fetch),
      new SarvamLLMAdapter(SARVAM_CFG, sarvamFetch as unknown as typeof fetch)
    );

    const spoken: string[] = [];
    let sttCb: (e: { type: "final"; text: string }) => void = () => undefined;
    const deps: SessionDeps = {
      send: vi.fn(),
      closeSocket: vi.fn(),
      loadCall: async () => ({
        attemptId: "att-1",
        systemPrompt: "System rules",
        openingLine: "Namaste",
        languageCode: "hi-IN",
        ttsSpeaker: "shubh_enhi_ads",
      }),
      markAnswered: vi.fn(async () => undefined),
      markEnded: vi.fn(async () => undefined),
      finish: vi.fn(async () => undefined),
      hangup: vi.fn(async () => undefined),
      openStt: (_r, cb) => {
        sttCb = cb as typeof sttCb;
        return { sendAudio: vi.fn(), close: vi.fn() };
      },
      speak: (_r, text, onPcm) => {
        spoken.push(text);
        onPcm(Buffer.alloc(320), true);
        return { done: Promise.resolve(), cancel: vi.fn() };
      },
      chat: async () => "",
      chatStructured: async (msgs) =>
        (await orchestrator.generateStructuredReply({ messages: msgs })).reply,
      maxCallSeconds: 50,
      guestSpeaksFirst: false,
      greetingDelayMs: 0,
    };

    const session = new CallSession(deps);
    await session.onMessage(
      JSON.stringify({
        event: "start",
        stream_sid: "s1",
        start: { call_sid: "c1", media_format: { sample_rate: 16000 } },
      })
    );

    // Turn 1: Groq 400 -> Sarvam succeeds
    sttCb({ type: "final", text: "Haan ji" });
    await vi.waitFor(() => expect(spoken).toContain("Sarvam turn 1 reply"));
    expect(spoken.filter((s) => s === "Sarvam turn 1 reply")).toHaveLength(1);

    // Turn 2: Groq succeeds and receives preserved history including Sarvam turn 1 assistant reply
    sttCb({ type: "final", text: "2 log aayenge" });
    await vi.waitFor(() => expect(spoken).toContain("Groq turn 2 reply"));
    const secondGroqCall = groqFetch.mock.calls[1] as unknown as [string, RequestInit];
    const secondBody = JSON.parse(String(secondGroqCall[1].body)) as { messages: ChatMessage[] };
    expect(secondBody.messages.some((m) => m.role === "assistant" && m.content === "Sarvam turn 1 reply")).toBe(true);
    expect(session.isEnded).toBe(false);
  });

  it("7. Both providers fail — CallSession speaks safe predefined fallback and stays alive", async () => {
    const groqFetch = vi.fn(async () => new Response("bad", { status: 400 }));
    const sarvamFetch = vi.fn(async () => new Response("down", { status: 503 }));
    const orchestrator = new FailoverLLMOrchestrator(
      new GroqLLMAdapter(GROQ_CFG, groqFetch as unknown as typeof fetch),
      new SarvamLLMAdapter(SARVAM_CFG, sarvamFetch as unknown as typeof fetch)
    );

    const spoken: string[] = [];
    let sttCb: (e: { type: "final"; text: string }) => void = () => undefined;
    const session = new CallSession({
      send: vi.fn(),
      closeSocket: vi.fn(),
      loadCall: async () => ({
        attemptId: "att-1",
        systemPrompt: "System rules",
        openingLine: "Namaste",
      }),
      markAnswered: vi.fn(async () => undefined),
      markEnded: vi.fn(async () => undefined),
      finish: vi.fn(async () => undefined),
      hangup: vi.fn(async () => undefined),
      openStt: (_r, cb) => {
        sttCb = cb as typeof sttCb;
        return { sendAudio: vi.fn(), close: vi.fn() };
      },
      speak: (_r, text, onPcm) => {
        spoken.push(text);
        onPcm(Buffer.alloc(320), true);
        return { done: Promise.resolve(), cancel: vi.fn() };
      },
      chat: async () => "",
      chatStructured: async (msgs) =>
        (await orchestrator.generateStructuredReply({ messages: msgs })).reply,
      maxCallSeconds: 50,
      guestSpeaksFirst: false,
      greetingDelayMs: 0,
    });

    await session.onMessage(
      JSON.stringify({
        event: "start",
        stream_sid: "s1",
        start: { call_sid: "c1", media_format: { sample_rate: 16000 } },
      })
    );
    sttCb({ type: "final", text: "Hello" });
    await vi.waitFor(() => expect(spoken.join(" ")).toContain(FALLBACK_LLM_LINE));
    expect(session.isEnded).toBe(false);
  });

  it("10. Never calls Groq and Sarvam in parallel (strictly sequential)", async () => {
    const order: string[] = [];
    const groqFetch = vi.fn(async () => {
      order.push("groq:start");
      await new Promise((r) => setTimeout(r, 15));
      order.push("groq:fail");
      return new Response("bad", { status: 400 });
    });
    const sarvamFetch = vi.fn(async () => {
      order.push("sarvam:start");
      return okJson("Sarvam sequential");
    });

    const orchestrator = new FailoverLLMOrchestrator(
      new GroqLLMAdapter(GROQ_CFG, groqFetch as unknown as typeof fetch),
      new SarvamLLMAdapter(SARVAM_CFG, sarvamFetch as unknown as typeof fetch)
    );

    await orchestrator.generateResponse(BASE_MESSAGES);
    expect(order).toEqual(["groq:start", "groq:fail", "sarvam:start"]);
  });
});
