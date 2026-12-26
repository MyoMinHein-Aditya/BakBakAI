import { describe, expect, it, vi } from "vitest";
import {
  assertSupportedSarvamLlmModel,
  parseEnv,
  resolveSarvamLlmModel,
} from "@/config/env";
import { NormalizedProviderError } from "@/modules/voice/providers/contracts";
import { createDefaultProviderRegistry } from "@/modules/voice/providers/registry";
import { SarvamLLMAdapter } from "@/modules/voice/providers/sarvam-llm.adapter";
import {
  chat,
  chatStructuredWithSarvam,
  sanitizeProviderError,
  type SarvamConfig,
} from "@/modules/voice/sarvam";

const BASE_ENV = {
  NEXT_PUBLIC_APP_URL: "http://localhost:3000",
  DATABASE_URL: "postgresql://user:pass@localhost:5432/db",
  AUTH_SECRET: "a-very-long-test-secret-that-is-32-chars-minimum",
  SARVAM_API_KEY: "sk_test_mock_key_only",
  LLM_PROVIDER: "sarvam",
  STT_PROVIDER: "sarvam",
  TTS_PROVIDER: "sarvam",
  SARVAM_STT_MODEL: "saaras:v4",
  SARVAM_TTS_MODEL: "bulbul:v4-flash",
  SARVAM_LLM_MODEL: "sarvam-105b",
};

const BASE_SARVAM_CONFIG: SarvamConfig = {
  apiKey: "sk_test_mock_key_only",
  baseUrl: "https://api.sarvam.ai",
  sttModel: "saaras:v4",
  ttsModel: "bulbul:v4-flash",
  ttsSpeaker: "shubh_enhi_ads",
  llmModel: "sarvam-105b",
};

describe("Sarvam LLM model enforcement and logging", () => {
  it("1. sends sarvam-105b and reasoning_effort=null in structured Sarvam requests", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  responseText: "Namaste! Aapko birthday party mein bulana tha.",
                  intent: "GREETING",
                  attendanceStatus: "UNKNOWN",
                  guestCount: null,
                  shouldHangup: false,
                  nextConversationState: "EVENT_INVITATION",
                }),
              },
            },
          ],
          usage: { prompt_tokens: 20, completion_tokens: 15, total_tokens: 35 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    const adapter = new SarvamLLMAdapter(BASE_SARVAM_CONFIG, fetchMock as unknown as typeof fetch);
    const result = await adapter.generateStructuredReply({
      messages: [
        { role: "system", content: "You are BakBak.ai." },
        { role: "user", content: "Hello" },
      ],
      correlationId: "corr-1",
    });

    expect(result.model).toBe("sarvam-105b");
    expect(result.provider).toBe("sarvam");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body));
    expect(body.model).toBe("sarvam-105b");
    expect(body.reasoning_effort).toBeNull();
  });

  it("2. never sends openai/gpt-oss-20b through any Sarvam runtime path", async () => {
    const env = parseEnv({
      ...BASE_ENV,
      GROQ_MODEL: "openai/gpt-oss-20b",
    });
    const bundle = createDefaultProviderRegistry().resolve(env);
    expect(bundle.llm.name).toBe("sarvam");
    expect(bundle.llm.model).toBe("sarvam-105b");
    expect(bundle.llm.model).not.toBe("openai/gpt-oss-20b");
  });

  it("3. rejects unsupported LLM_MODEL or SARVAM_LLM_MODEL at startup", () => {
    expect(() =>
      parseEnv({
        ...BASE_ENV,
        LLM_MODEL: "openai/gpt-oss-20b",
      })
    ).toThrow(/Unsupported Sarvam LLM model in LLM_MODEL: "openai\/gpt-oss-20b"/);

    expect(() =>
      parseEnv({
        ...BASE_ENV,
        SARVAM_LLM_MODEL: "openai/gpt-oss-20b",
      })
    ).toThrow(/SARVAM_LLM_MODEL/);
  });

  it("4. respects valid sarvam-105b and sarvam-105b-conversations env configuration", () => {
    const env105b = parseEnv({ ...BASE_ENV, LLM_MODEL: "sarvam-105b" });
    expect(resolveSarvamLlmModel(env105b)).toBe("sarvam-105b");

    const envConv = parseEnv({ ...BASE_ENV, LLM_MODEL: "sarvam-105b-conversations" });
    expect(resolveSarvamLlmModel(envConv)).toBe("sarvam-105b-conversations");
    expect(createDefaultProviderRegistry().resolve(envConv).llm.model).toBe(
      "sarvam-105b-conversations"
    );
  });

  it("5. prevents org/agent/config overrides from injecting an unsupported model", async () => {
    expect(() =>
      new SarvamLLMAdapter({ ...BASE_SARVAM_CONFIG, llmModel: "openai/gpt-oss-20b" })
    ).toThrow(/Unsupported Sarvam LLM model/);

    await expect(
      chatStructuredWithSarvam(
        { ...BASE_SARVAM_CONFIG, llmModel: "gpt-4o-mini" },
        [{ role: "user", content: "Hi" }],
        { fetchFn: vi.fn() as unknown as typeof fetch }
      )
    ).rejects.toThrow(/Unsupported Sarvam LLM model/);

    await expect(
      chat(
        { ...BASE_SARVAM_CONFIG, llmModel: "openai/gpt-oss-20b" },
        [{ role: "user", content: "Hi" }],
        { fetchFn: vi.fn() as unknown as typeof fetch }
      )
    ).rejects.toThrow(/Unsupported Sarvam LLM model/);

    expect(() => assertSupportedSarvamLlmModel("llama-3.3-70b-versatile", "agentOverride")).toThrow(
      /agentOverride/
    );
  });

  it("6. treats HTTP 400 model/request errors as non-retryable and sanitizes secrets", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          error: {
            message: "Invalid model requested with key sk_secret_12345",
            code: "invalid_model",
          },
        }),
        { status: 400, headers: { "Content-Type": "application/json" } }
      )
    );

    const adapter = new SarvamLLMAdapter(BASE_SARVAM_CONFIG, fetchMock as unknown as typeof fetch);

    let caught: unknown = null;
    try {
      await adapter.generateStructuredReply({
        messages: [{ role: "user", content: "Hello" }],
        correlationId: "corr-400",
      });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(NormalizedProviderError);
    const normalized = caught as NormalizedProviderError;
    expect(normalized.details.code).toBe("SARVAM_HTTP_400");
    expect(normalized.details.retryable).toBe(false);
    expect(normalized.message).not.toContain("sk_secret_12345");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    expect(sanitizeProviderError("Bearer abc.def sk_live_xyz")).toBe(
      "Bearer [REDACTED] [REDACTED_KEY]"
    );
  });

  it("7. keeps Sarvam STT and TTS provider resolution unaffected", () => {
    const env = parseEnv(BASE_ENV);
    const bundle = createDefaultProviderRegistry().resolve(env);
    expect(bundle.stt.name).toBe("sarvam");
    expect(bundle.stt.model).toBe("saaras:v4");
    expect(bundle.tts.name).toBe("sarvam");
    expect(bundle.tts.model).toBe("bulbul:v4-flash");
  });

  it("8. keeps Exotel environment validation unaffected", () => {
    const env = parseEnv({
      ...BASE_ENV,
      VOICE_PROVIDER: "exotel",
      EXOTEL_ACCOUNT_SID: "sid_test",
      EXOTEL_API_KEY: "key_test",
      EXOTEL_API_TOKEN: "token_test",
      EXOTEL_CALLER_ID: "09513886363",
      EXOTEL_APP_ID: "1428912",
    });
    expect(env.VOICE_PROVIDER).toBe("exotel");
    expect(env.EXOTEL_APP_ID).toBe("1428912");
  });
});
