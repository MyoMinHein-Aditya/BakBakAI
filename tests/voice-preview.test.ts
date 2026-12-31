import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppError, BadGatewayError, UnauthorizedError, ValidationError } from "@/lib/errors";
import {
  clearVoicePreviewCaches,
  generateVoicePreview,
  PREVIEW_LANGUAGES,
  VOICE_PREVIEW_MODEL_ID,
  VOICE_PREVIEW_SAMPLE_RATE,
  VOICE_PREVIEW_SAMPLE_TEXTS,
  type PreviewLanguage,
  type SpeakFn,
  type VoicePreviewDeps,
} from "@/modules/voices/voice-preview.service";

const mockRequireAuth = vi.fn();
vi.mock("@/modules/auth", async () => {
  const actual = await vi.importActual<typeof import("@/modules/auth")>("@/modules/auth");
  return {
    ...actual,
    requireAuth: (...args: unknown[]) => mockRequireAuth(...args),
  };
});

const mockModuleSpeak = vi.fn<SpeakFn>();
vi.mock("@/modules/voice/sarvam", async () => {
  const actual = await vi.importActual<typeof import("@/modules/voice/sarvam")>(
    "@/modules/voice/sarvam"
  );
  return {
    ...actual,
    speak: (...args: Parameters<SpeakFn>) => mockModuleSpeak(...args),
  };
});

const MALE_SPEAKERS = [
  "shubh_enhi_ads",
  "aayan_hi_conversational",
  "kabir_hi_conversational",
  "rahul_hi_conversational",
] as const;

const FEMALE_SPEAKERS = [
  "kavya_hi_conversational",
  "simran_enhi_customer",
  "ishita_enhi_companion",
  "ritu_hi_customer",
] as const;

const TEST_ENV: NonNullable<VoicePreviewDeps["env"]> = {
  SARVAM_API_KEY: "test-sarvam-api-key",
  SARVAM_BASE_URL: "https://api.sarvam.ai",
  SARVAM_STT_MODEL: "saaras:v4",
  SARVAM_LLM_MODEL: "sarvam-105b",
};

function createFakePcmPayload(label: string): Buffer {
  // Linear16 PCM requires an even number of bytes; pad to 16 bytes minimum.
  const raw = Buffer.from(`pcm:${label}`, "utf8");
  return raw.length % 2 === 0 ? raw : Buffer.concat([raw, Buffer.from([0])]);
}

function createSuccessfulSpeakMock(pcmPayload: Buffer) {
  return vi.fn<SpeakFn>((_config, _rate, _text, onPcm) => {
    const done = Promise.resolve().then(() => {
      onPcm(pcmPayload, true);
    });
    return {
      done,
      cancel: vi.fn(),
    };
  });
}

function assertValidWavBuffer(wav: Buffer, expectedPcm: Buffer, expectedSampleRate = 16000): void {
  expect(Buffer.isBuffer(wav)).toBe(true);
  expect(wav.length).toBe(44 + expectedPcm.length);

  // 44-byte RIFF/WAVE header checks
  expect(wav.subarray(0, 4).toString("ascii")).toBe("RIFF");
  expect(wav.readUInt32LE(4)).toBe(36 + expectedPcm.length);
  expect(wav.subarray(8, 12).toString("ascii")).toBe("WAVE");
  expect(wav.subarray(12, 16).toString("ascii")).toBe("fmt ");
  expect(wav.readUInt32LE(16)).toBe(16); // PCM subchunk size
  expect(wav.readUInt16LE(20)).toBe(1); // PCM format
  expect(wav.readUInt16LE(22)).toBe(1); // Mono
  expect(wav.readUInt32LE(24)).toBe(expectedSampleRate);
  expect(wav.subarray(36, 40).toString("ascii")).toBe("data");
  expect(wav.readUInt32LE(40)).toBe(expectedPcm.length);

  // Payload check
  expect(wav.subarray(44).equals(expectedPcm)).toBe(true);
}

describe("voice-preview.service", () => {
  beforeEach(() => {
    clearVoicePreviewCaches();
    vi.clearAllMocks();
  });

  describe("All 4 Male speakers x 2 languages (8 combinations)", () => {
    const maleCombinations = MALE_SPEAKERS.flatMap((speakerId) =>
      PREVIEW_LANGUAGES.map((languageCode) => ({ speakerId, languageCode }))
    );

    it.each(maleCombinations)(
      "synthesizes valid WAV preview for male speaker $speakerId in $languageCode",
      async ({ speakerId, languageCode }: { speakerId: string; languageCode: PreviewLanguage }) => {
        const expectedPcm = createFakePcmPayload(`${speakerId}:${languageCode}`);
        const speakMock = createSuccessfulSpeakMock(expectedPcm);

        const result = await generateVoicePreview({
          speakerId,
          languageCode,
          userId: "user_male_test",
          deps: { env: TEST_ENV, speak: speakMock },
        });

        expect(speakMock).toHaveBeenCalledTimes(1);
        const [config, rate, text, _onPcm, options] = speakMock.mock.calls[0]!;
        expect(config.ttsModel).toBe(VOICE_PREVIEW_MODEL_ID);
        expect(config.ttsSpeaker).toBe(speakerId);
        expect(rate).toBe(VOICE_PREVIEW_SAMPLE_RATE);
        expect(text).toBe(VOICE_PREVIEW_SAMPLE_TEXTS[languageCode]);
        expect(text.trim().length).toBeGreaterThan(0);
        expect(options?.speaker).toBe(speakerId);
        expect(options?.languageCode).toBe(languageCode);

        expect(result.speakerId).toBe(speakerId);
        expect(result.languageCode).toBe(languageCode);
        expect(result.modelId).toBe(VOICE_PREVIEW_MODEL_ID);
        assertValidWavBuffer(result.wav, expectedPcm, VOICE_PREVIEW_SAMPLE_RATE);
      }
    );
  });

  describe("All 4 Female speakers x 2 languages (8 combinations)", () => {
    const femaleCombinations = FEMALE_SPEAKERS.flatMap((speakerId) =>
      PREVIEW_LANGUAGES.map((languageCode) => ({ speakerId, languageCode }))
    );

    it.each(femaleCombinations)(
      "synthesizes valid WAV preview for female speaker $speakerId in $languageCode",
      async ({ speakerId, languageCode }: { speakerId: string; languageCode: PreviewLanguage }) => {
        const expectedPcm = createFakePcmPayload(`${speakerId}:${languageCode}`);
        const speakMock = createSuccessfulSpeakMock(expectedPcm);

        const result = await generateVoicePreview({
          speakerId,
          languageCode,
          userId: "user_female_test",
          deps: { env: TEST_ENV, speak: speakMock },
        });

        expect(speakMock).toHaveBeenCalledTimes(1);
        const [config, rate, text, _onPcm, options] = speakMock.mock.calls[0]!;
        expect(config.ttsModel).toBe(VOICE_PREVIEW_MODEL_ID);
        expect(config.ttsSpeaker).toBe(speakerId);
        expect(rate).toBe(VOICE_PREVIEW_SAMPLE_RATE);
        expect(text).toBe(VOICE_PREVIEW_SAMPLE_TEXTS[languageCode]);
        expect(text.trim().length).toBeGreaterThan(0);
        expect(options?.speaker).toBe(speakerId);
        expect(options?.languageCode).toBe(languageCode);

        expect(result.speakerId).toBe(speakerId);
        expect(result.languageCode).toBe(languageCode);
        expect(result.modelId).toBe(VOICE_PREVIEW_MODEL_ID);
        assertValidWavBuffer(result.wav, expectedPcm, VOICE_PREVIEW_SAMPLE_RATE);
      }
    );
  });

  describe("Invalid speaker rejection", () => {
    it.each(["unknown_speaker", "shubh", "kavya", "", "   "])(
      "rejects invalid speaker %j with 400 ValidationError without calling speak()",
      async (invalidSpeaker) => {
        const speakMock = createSuccessfulSpeakMock(createFakePcmPayload("unused"));

        await expect(
          generateVoicePreview({
            speakerId: invalidSpeaker,
            languageCode: "hi-IN",
            userId: "user_invalid_speaker",
            deps: { env: TEST_ENV, speak: speakMock },
          })
        ).rejects.toSatisfy((err: unknown) => {
          return err instanceof ValidationError && err.statusCode === 400;
        });

        expect(speakMock).not.toHaveBeenCalled();
      }
    );
  });

  describe("Invalid language rejection", () => {
    it.each(["ta-IN", "fr-FR", "", "   "])(
      "rejects unsupported language %j with 400 ValidationError without calling speak()",
      async (invalidLanguage) => {
        const speakMock = createSuccessfulSpeakMock(createFakePcmPayload("unused"));

        await expect(
          generateVoicePreview({
            speakerId: "shubh_enhi_ads",
            languageCode: invalidLanguage,
            userId: "user_invalid_lang",
            deps: { env: TEST_ENV, speak: speakMock },
          })
        ).rejects.toSatisfy((err: unknown) => {
          return err instanceof ValidationError && err.statusCode === 400;
        });

        expect(speakMock).not.toHaveBeenCalled();
      }
    );
  });

  describe("Provider error & timeout handling", () => {
    it("propagates provider timeout/error as BadGatewayError and does NOT cache failed response", async () => {
      const speakMock = vi
        .fn<SpeakFn>()
        .mockImplementationOnce(() => ({
          done: Promise.reject(new Error("WebSocket synthesis timed out after 12000ms")),
          cancel: vi.fn(),
        }))
        .mockImplementationOnce((_config, _rate, _text, onPcm) => ({
          done: Promise.resolve().then(() => {
            onPcm(createFakePcmPayload("retry-success"), true);
          }),
          cancel: vi.fn(),
        }));

      await expect(
        generateVoicePreview({
          speakerId: "shubh_enhi_ads",
          languageCode: "en-IN",
          userId: "user_timeout",
          deps: { env: TEST_ENV, speak: speakMock },
        })
      ).rejects.toBeInstanceOf(BadGatewayError);

      // Subsequent call must invoke speak() again (failure was not cached)
      const retryResult = await generateVoicePreview({
        speakerId: "shubh_enhi_ads",
        languageCode: "en-IN",
        userId: "user_timeout",
        deps: { env: TEST_ENV, speak: speakMock },
      });

      expect(speakMock).toHaveBeenCalledTimes(2);
      assertValidWavBuffer(retryResult.wav, createFakePcmPayload("retry-success"));
    });

    it("throws 503 AppError (TTS_UNAVAILABLE) when SARVAM_API_KEY is missing", async () => {
      const speakMock = createSuccessfulSpeakMock(createFakePcmPayload("unused"));

      await expect(
        generateVoicePreview({
          speakerId: "kavya_hi_conversational",
          languageCode: "hi-IN",
          userId: "user_no_key",
          deps: {
            env: { ...TEST_ENV, SARVAM_API_KEY: "" },
            speak: speakMock,
          },
        })
      ).rejects.toSatisfy((err: unknown) => {
        return (
          err instanceof AppError &&
          err.statusCode === 503 &&
          err.code === "TTS_UNAVAILABLE"
        );
      });

      expect(speakMock).not.toHaveBeenCalled();
    });

    it("throws BadGatewayError when provider returns empty PCM and does NOT cache", async () => {
      const speakMock = vi
        .fn<SpeakFn>()
        .mockImplementationOnce((_config, _rate, _text, onPcm) => ({
          done: Promise.resolve().then(() => {
            onPcm(Buffer.alloc(0), true);
          }),
          cancel: vi.fn(),
        }))
        .mockImplementationOnce((_config, _rate, _text, onPcm) => ({
          done: Promise.resolve().then(() => {
            onPcm(createFakePcmPayload("non-empty"), true);
          }),
          cancel: vi.fn(),
        }));

      await expect(
        generateVoicePreview({
          speakerId: "aayan_hi_conversational",
          languageCode: "hi-IN",
          userId: "user_empty_pcm",
          deps: { env: TEST_ENV, speak: speakMock },
        })
      ).rejects.toBeInstanceOf(BadGatewayError);

      // Must retry speak() since empty audio should not be cached
      const retryResult = await generateVoicePreview({
        speakerId: "aayan_hi_conversational",
        languageCode: "hi-IN",
        userId: "user_empty_pcm",
        deps: { env: TEST_ENV, speak: speakMock },
      });

      expect(speakMock).toHaveBeenCalledTimes(2);
      assertValidWavBuffer(retryResult.wav, createFakePcmPayload("non-empty"));
    });
  });

  describe("Caching & duplicate concurrent request deduplication", () => {
    it("invokes speak() only ONCE when called twice sequentially with same (speakerId, languageCode)", async () => {
      const expectedPcm = createFakePcmPayload("cached-seq");
      const speakMock = createSuccessfulSpeakMock(expectedPcm);

      const first = await generateVoicePreview({
        speakerId: "simran_enhi_customer",
        languageCode: "en-IN",
        userId: "user_cache_seq",
        deps: { env: TEST_ENV, speak: speakMock },
      });

      const second = await generateVoicePreview({
        speakerId: "simran_enhi_customer",
        languageCode: "en-IN",
        userId: "user_cache_seq",
        deps: { env: TEST_ENV, speak: speakMock },
      });

      expect(speakMock).toHaveBeenCalledTimes(1);
      expect(second.wav.equals(first.wav)).toBe(true);
      assertValidWavBuffer(second.wav, expectedPcm);
    });

    it("invokes speak() only ONCE when called concurrently via Promise.all for same (speakerId, languageCode)", async () => {
      const expectedPcm = createFakePcmPayload("dedup-concurrent");
      let resolveDone!: () => void;
      const speakMock = vi.fn<SpeakFn>((_config, _rate, _text, onPcm) => {
        const done = new Promise<void>((resolve) => {
          resolveDone = () => {
            onPcm(expectedPcm, true);
            resolve();
          };
        });
        return {
          done,
          cancel: vi.fn(),
        };
      });

      const p1 = generateVoicePreview({
        speakerId: "kabir_hi_conversational",
        languageCode: "hi-IN",
        userId: "user_concurrent_1",
        deps: { env: TEST_ENV, speak: speakMock },
      });
      const p2 = generateVoicePreview({
        speakerId: "kabir_hi_conversational",
        languageCode: "hi-IN",
        userId: "user_concurrent_2",
        deps: { env: TEST_ENV, speak: speakMock },
      });

      // Allow both calls to reach in-flight map, then resolve the single TTS stream
      await Promise.resolve();
      resolveDone();

      const [res1, res2] = await Promise.all([p1, p2]);
      expect(speakMock).toHaveBeenCalledTimes(1);
      expect(res1.wav.equals(res2.wav)).toBe(true);
      assertValidWavBuffer(res1.wav, expectedPcm);
    });
  });
});

describe("POST /api/v1/voices/preview", () => {
  beforeEach(() => {
    clearVoicePreviewCaches();
    vi.clearAllMocks();
  });

  it("returns 401 when unauthenticated", async () => {
    mockRequireAuth.mockRejectedValue(new UnauthorizedError());

    const { POST } = await import("@/app/api/v1/voices/preview/route");
    const request = new NextRequest("http://localhost:3000/api/v1/voices/preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ speakerId: "shubh_enhi_ads", languageCode: "en-IN" }),
    });

    const response = await POST(request, { params: Promise.resolve({}) });
    expect(response.status).toBe(401);
    expect(mockModuleSpeak).not.toHaveBeenCalled();
  });

  it("returns 400 on invalid JSON body", async () => {
    mockRequireAuth.mockResolvedValue({ userId: "user_route_test", role: "host" });

    const { POST } = await import("@/app/api/v1/voices/preview/route");
    const request = new NextRequest("http://localhost:3000/api/v1/voices/preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{not-valid-json",
    });

    const response = await POST(request, { params: Promise.resolve({}) });
    expect(response.status).toBe(400);
    expect(mockModuleSpeak).not.toHaveBeenCalled();
  });
});
