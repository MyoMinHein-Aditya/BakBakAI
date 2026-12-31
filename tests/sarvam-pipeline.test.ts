import { describe, expect, it, vi } from "vitest";
import { parseEnv } from "@/config/env";
import { createDefaultProviderRegistry } from "@/modules/voice/providers/registry";
import { SarvamLLMAdapter } from "@/modules/voice/providers/sarvam-llm.adapter";
import { SarvamSTTAdapter } from "@/modules/voice/providers/sarvam-stt.adapter";
import { SarvamTTSAdapter } from "@/modules/voice/providers/sarvam-tts.adapter";
import { CallSession, type SessionDeps } from "@/modules/voice/session";

describe("Complete Sarvam STT + LLM (sarvam-105b) + TTS Pipeline (Zero Groq)", () => {
  it("resolves Sarvam STT, Sarvam LLM (sarvam-105b), and Sarvam TTS without GROQ_API_KEY", () => {
    const env = parseEnv({
      NEXT_PUBLIC_APP_URL: "http://localhost:3000",
      DATABASE_URL: "postgresql://u:p@localhost:5432/db",
      REDIS_URL: "redis://127.0.0.1:6379",
      AUTH_SECRET: "x".repeat(32),
      SARVAM_API_KEY: "sk_test_only",
    });

    expect(env.LLM_PROVIDER).toBe("sarvam");
    expect(env.SARVAM_LLM_MODEL).toBe("sarvam-105b");

    const bundle = createDefaultProviderRegistry().resolve(env);
    expect(bundle.stt).toBeInstanceOf(SarvamSTTAdapter);
    expect(bundle.llm).toBeInstanceOf(SarvamLLMAdapter);
    expect(bundle.tts).toBeInstanceOf(SarvamTTSAdapter);
    expect(bundle.llm.name).toBe("sarvam");
    expect(bundle.llm.model).toBe("sarvam-105b");
    expect(bundle.tts.model).toBe("bulbul:v4-flash");
  });

  it("calls /v1/chat/completions with api-subscription-key and sarvam-105b and classifies errors", async () => {
    let capturedUrl = "";
    let capturedHeaders: Record<string, string> = {};
    let capturedBody: Record<string, unknown> = {};

    const fetchOk = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      capturedUrl = String(url);
      capturedHeaders = init?.headers as Record<string, string>;
      capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  response_text: "Bahut badhiya! Kitne log aayenge?",
                  intent: "RSVP_ACCEPT",
                  attendance_status: "YES",
                  attendee_count: null,
                  requires_clarification: true,
                  should_end_call: false,
                }),
              },
            },
          ],
          usage: { prompt_tokens: 60, completion_tokens: 25, total_tokens: 85 },
        }),
        { status: 200 }
      );
    });

    const adapter = new SarvamLLMAdapter(
      {
        apiKey: "sk_test",
        baseUrl: "https://api.sarvam.ai",
        sttModel: "saaras:v4",
        ttsModel: "bulbul:v4-flash",
        ttsSpeaker: "shubh_enhi_ads",
        llmModel: "sarvam-105b",
      },
      fetchOk as unknown as typeof fetch
    );

    const res = await adapter.generateStructuredReply({
      messages: [
        { role: "system", content: "System" },
        { role: "user", content: "Haan main aaunga" },
      ],
      correlationId: "corr-sarvam-1",
    });

    expect(capturedUrl).toBe("https://api.sarvam.ai/v1/chat/completions");
    expect(capturedHeaders["api-subscription-key"]).toBe("sk_test");
    expect(capturedBody.model).toBe("sarvam-105b");
    expect(capturedBody.response_format).toEqual({ type: "json_object" });
    expect(res.provider).toBe("sarvam");
    expect(res.reply.intent).toBe("RSVP_ACCEPT");

    // 402 empty credit balance -> non-retryable
    const fetch402 = vi.fn(async () => new Response("no credits", { status: 402 }));
    const adapter402 = new SarvamLLMAdapter(
      {
        apiKey: "sk_test",
        baseUrl: "https://api.sarvam.ai",
        sttModel: "saaras:v4",
        ttsModel: "bulbul:v4-flash",
        ttsSpeaker: "shubh_enhi_ads",
        llmModel: "sarvam-105b",
      },
      fetch402 as unknown as typeof fetch
    );
    await expect(
      adapter402.generateStructuredReply({
        messages: [{ role: "user", content: "Hi" }],
      })
    ).rejects.toMatchObject({ details: expect.objectContaining({ retryable: false }) });

    // 503 -> retryable
    const fetch503 = vi.fn(async () => new Response("unavailable", { status: 503 }));
    const adapter503 = new SarvamLLMAdapter(
      {
        apiKey: "sk_test",
        baseUrl: "https://api.sarvam.ai",
        sttModel: "saaras:v4",
        ttsModel: "bulbul:v4-flash",
        ttsSpeaker: "shubh_enhi_ads",
        llmModel: "sarvam-105b",
      },
      fetch503 as unknown as typeof fetch
    );
    await expect(
      adapter503.generateStructuredReply({
        messages: [{ role: "user", content: "Hi" }],
      })
    ).rejects.toMatchObject({ details: expect.objectContaining({ retryable: true }) });
  });

  it("runs mocked Exotel -> CallSession -> Sarvam LLM -> Sarvam TTS end-to-end", async () => {
    const fetchSarvam = vi.fn(async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  response_text: "Dhanyavaad! Maine 2 logon ke liye note kar liya hai.",
                  intent: "RSVP_ACCEPT",
                  attendance_status: "YES",
                  attendee_count: 2,
                  requires_clarification: false,
                  should_end_call: false,
                }),
              },
            },
          ],
          usage: { prompt_tokens: 40, completion_tokens: 20, total_tokens: 60 },
        }),
        { status: 200 }
      )
    );

    const llm = new SarvamLLMAdapter(
      {
        apiKey: "sk_test",
        baseUrl: "https://api.sarvam.ai",
        sttModel: "saaras:v4",
        ttsModel: "bulbul:v4-flash",
        ttsSpeaker: "shubh_enhi_ads",
        llmModel: "sarvam-105b",
      },
      fetchSarvam as unknown as typeof fetch
    );

    const spoken: string[] = [];
    const sent: string[] = [];
    let sttCb: (e: { type: "final"; text: string }) => void = () => undefined;

    const deps: SessionDeps = {
      send: (t) => sent.push(t),
      closeSocket: vi.fn(),
      loadCall: async () => ({
        attemptId: "att-1",
        systemPrompt: "System prompt",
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
      speak: (_r, text, onPcm, opts) => {
        expect(opts?.speaker).toBe("shubh_enhi_ads");
        spoken.push(text);
        onPcm(Buffer.alloc(640), true);
        return { done: Promise.resolve(), cancel: vi.fn() };
      },
      chat: async () => "",
      chatStructured: async (msgs) => (await llm.generateStructuredReply({ messages: msgs })).reply,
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

    sttCb({ type: "final", text: "Haan, hum 2 log aayenge" });
    await vi.waitFor(() =>
      expect(spoken.join(" ")).toContain("Maine 2 logon ke liye note kar liya hai.")
    );
    expect(sent.some((f) => f.includes('"event":"media"'))).toBe(true);
  });
});
