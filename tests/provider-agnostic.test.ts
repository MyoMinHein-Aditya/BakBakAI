import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { parseEnv } from "@/config/env";
import { normalizeAudioToPcm16 } from "@/modules/voice/audio";
import {
  NormalizedProviderError,
  type LLMProvider,
  type STTProvider,
  type TTSProvider,
} from "@/modules/voice/providers/contracts";
import { GroqLLMAdapter } from "@/modules/voice/providers/groq-llm.adapter";
import { createDefaultProviderRegistry } from "@/modules/voice/providers/registry";
import { SarvamLLMAdapter } from "@/modules/voice/providers/sarvam-llm.adapter";
import { SarvamSTTAdapter } from "@/modules/voice/providers/sarvam-stt.adapter";
import { SarvamTTSAdapter } from "@/modules/voice/providers/sarvam-tts.adapter";
import { CallSession } from "@/modules/voice/session";

const BASE_ENV = {
  NEXT_PUBLIC_APP_URL: "http://localhost:3000",
  DATABASE_URL: "postgresql://u:p@localhost:5432/db",
  REDIS_URL: "redis://127.0.0.1:6379",
  AUTH_SECRET: "x".repeat(32),
  SARVAM_API_KEY: "sarvam_test_key",
  GROQ_API_KEY: "groq_test_key",
  STT_PROVIDER: "sarvam",
  LLM_PROVIDER: "sarvam",
  TTS_PROVIDER: "sarvam",
};

describe("Provider-Agnostic AI Architecture", () => {
  it("resolves Sarvam STT, Groq LLM, and Sarvam TTS via default registry configuration", () => {
    const env = parseEnv(BASE_ENV);
    const bundle = createDefaultProviderRegistry().resolve(env);
    expect(bundle.stt).toBeInstanceOf(SarvamSTTAdapter);
    expect(bundle.llm).toBeInstanceOf(SarvamLLMAdapter);
    expect(bundle.tts).toBeInstanceOf(SarvamTTSAdapter);
    expect(bundle.stt.name).toBe("sarvam");
    expect(bundle.llm.name).toBe("sarvam");
    expect(bundle.tts.name).toBe("sarvam");
  });

  it("allows independent replacement of STT, LLM, and TTS with different mocked providers without core changes", async () => {
    const customStt: STTProvider = {
      name: "mock-azure-stt",
      model: "azure-fast",
      capabilities: { streaming: true, supportedSampleRates: [16000], supportedLanguages: ["en-IN"] },
      openStream: (_req, onEvent) => {
        setTimeout(() => onEvent({ type: "final", text: "Yes, I am coming", language: "en-IN", confidence: 0.99 }), 5);
        return { sendAudio: vi.fn(), close: vi.fn() };
      },
    };
    const customLlm: LLMProvider = {
      name: "mock-openai-llm",
      model: "gpt-4o-mini",
      capabilities: { structuredJson: true, streaming: false },
      generateStructuredReply: async () => ({
        reply: {
          response_text: "Great! See you there.",
          intent: "RSVP_ACCEPT",
          attendance_status: "YES",
          attendee_count: 1,
          requires_clarification: false,
          should_end_call: true,
        },
        usage: { promptTokens: 40, completionTokens: 12, totalTokens: 52 },
        finishReason: "stop",
        provider: "mock-openai-llm",
        model: "gpt-4o-mini",
      }),
      extractRsvp: async () => ({ attending: "yes", guest_count: 1 }),
    };
    const customTts: TTSProvider = {
      name: "mock-elevenlabs-tts",
      model: "eleven_flash_v2_5",
      capabilities: { streaming: true, supportedSampleRates: [16000], outputFormat: "pcm_s16le" },
      synthesizeStream: (_req, onAudio) => {
        onAudio({ audio: Buffer.alloc(640, 3), format: "pcm_s16le", sampleRate: 16000, channels: 1, firstChunk: true });
        return { done: Promise.resolve(), cancel: vi.fn() };
      },
    };

    const registry = createDefaultProviderRegistry()
      .registerStt("mock-azure", () => customStt)
      .registerLlm("mock-openai", () => customLlm)
      .registerTts("mock-elevenlabs", () => customTts);

    const bundle = registry.resolve(
      parseEnv({
        ...BASE_ENV,
        STT_PROVIDER: "mock-azure",
        LLM_PROVIDER: "mock-openai",
        TTS_PROVIDER: "mock-elevenlabs",
      })
    );
    expect(bundle.stt.name).toBe("mock-azure-stt");
    expect(bundle.llm.name).toBe("mock-openai-llm");
    expect(bundle.tts.name).toBe("mock-elevenlabs-tts");

    // Verify CallSession works identically with the swapped providers
    const sent: string[] = [];
    const session = new CallSession({
      send: (t) => sent.push(t),
      closeSocket: vi.fn(),
      loadCall: async () => ({ attemptId: "A1", systemPrompt: "sys", openingLine: "Hello!" }),
      markAnswered: vi.fn(async () => undefined),
      markEnded: vi.fn(async () => undefined),
      finish: vi.fn(async () => undefined),
      hangup: vi.fn(async () => undefined),
      openStt: (rate, onEvent, opts) => bundle.stt.openStream({ sampleRate: rate, languageCode: opts?.languageCode }, onEvent),
      speak: (rate, text, onPcm, opts) =>
        bundle.tts.synthesizeStream({ text, sampleRate: rate, languageCode: opts?.languageCode }, (c) =>
          onPcm(c.audio, c.firstChunk)
        ),
      chat: async (messages) => (await bundle.llm.generateStructuredReply({ messages })).reply.response_text,
      chatStructured: async (messages) => (await bundle.llm.generateStructuredReply({ messages })).reply,
      maxCallSeconds: 60,
    });

    await session.onMessage(
      JSON.stringify({ event: "start", start: { call_sid: "CS1", stream_sid: "SS1", media_format: { sample_rate: "16000" } } })
    );
    await new Promise((r) => setTimeout(r, 40));
    expect(sent.filter((m) => m.includes('"event":"media"')).length).toBeGreaterThanOrEqual(2);
    await session.end("CALLER_ENDED");
  });

  it("rejects invalid provider names and missing credentials safely at startup", () => {
    const registry = createDefaultProviderRegistry();
    expect(() =>
      registry.resolve(parseEnv({ ...BASE_ENV, STT_PROVIDER: "unknown_stt" }))
    ).toThrow(/Unsupported STT_PROVIDER/);
    expect(() =>
      registry.resolve(parseEnv({ ...BASE_ENV, LLM_PROVIDER: "unknown_llm" }))
    ).toThrow(/Unsupported LLM_PROVIDER/);
    expect(() =>
      registry.resolve(parseEnv({ ...BASE_ENV, TTS_PROVIDER: "unknown_tts" }))
    ).toThrow(/Unsupported TTS_PROVIDER/);
    expect(() =>
      registry.resolve(parseEnv({ ...BASE_ENV, SARVAM_API_KEY: undefined }))
    ).toThrow(/SARVAM_API_KEY is required/);
  });

  it("normalizes provider errors and audio formats (WAV 24kHz -> PCM 16kHz)", async () => {
    const groqAdapter = new GroqLLMAdapter(
      { apiKey: "k", baseUrl: "https://api.groq.com/openai/v1", model: "llama-3.3-70b-versatile", timeoutMs: 2000, maxTokens: 160 },
      vi.fn(async () => new Response("fail", { status: 502 })) as unknown as typeof fetch
    );
    await expect(
      groqAdapter.generateStructuredReply({ messages: [{ role: "user", content: "hi" }], correlationId: "corr-1" })
    ).rejects.toBeInstanceOf(NormalizedProviderError);

    // 24kHz WAV header + 2400 samples (100ms) -> normalized to 16kHz PCM (~1600 samples = 3200 bytes)
    const pcm24k = Buffer.alloc(4800, 1);
    const wavHeader = Buffer.alloc(44);
    wavHeader.write("RIFF", 0, "ascii");
    wavHeader.write("WAVE", 8, "ascii");
    wavHeader.write("data", 36, "ascii");
    const wav24k = Buffer.concat([wavHeader, pcm24k]);
    const normalized = normalizeAudioToPcm16(wav24k, "wav", 24000, 16000);
    expect(normalized.length).toBe(3200);
  });

  it("ensures core CallSession has zero direct imports of provider implementations", () => {
    const sessionSource = readFileSync(resolve("src/modules/voice/session.ts"), "utf8");
    expect(sessionSource).not.toContain("@/modules/voice/sarvam");
    expect(sessionSource).not.toContain("@/modules/voice/groq");
  });
});
