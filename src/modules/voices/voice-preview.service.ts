import { getServerEnv, type ServerEnv } from "@/config/env";
import { AppError, BadGatewayError, RateLimitError, ValidationError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { speak, type SarvamConfig, type TtsHandle } from "@/modules/voice/sarvam";
import {
  APPROVED_VOICE_IDS,
  validateTtsCompatibility,
  type ApprovedVoiceId,
} from "@/modules/voice/tts-compatibility";

export const PREVIEW_LANGUAGES = ["hi-IN", "en-IN"] as const;
export type PreviewLanguage = (typeof PREVIEW_LANGUAGES)[number];

export const VOICE_PREVIEW_MODEL_ID = "bulbul:v4-flash" as const;
export const VOICE_PREVIEW_SAMPLE_RATE = 16000 as const;
export const VOICE_PREVIEW_TIMEOUT_MS = 12_000;

export const VOICE_PREVIEW_SAMPLE_TEXTS: Record<PreviewLanguage, string> = {
  "hi-IN": "नमस्ते! मैं आपका एआई असिस्टेंट हूँ। आज के कार्यक्रम में आपका हार्दिक स्वागत है।",
  "en-IN":
    "Hello! I am your AI event assistant. We would be delighted to welcome you to our upcoming celebration.",
};

const CACHE_MAX_ENTRIES = 32;
const CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour
const RATE_LIMIT_WINDOW_MS = 60 * 1000; // 1 minute
const RATE_LIMIT_MAX_REQUESTS = 30;
const RATE_LIMIT_MAX_USERS = 1000;

interface CachedPreviewEntry {
  wav: Buffer;
  expiresAt: number;
}

const previewCache = new Map<string, CachedPreviewEntry>();
const inFlightRequests = new Map<string, Promise<GenerateVoicePreviewResult>>();
const userRateLimits = new Map<string, { count: number; resetAt: number }>();

/**
 * Clears in-memory preview cache, in-flight deduplication map, and rate-limit buckets.
 * Intended for deterministic unit testing.
 */
export function clearVoicePreviewCaches(): void {
  previewCache.clear();
  inFlightRequests.clear();
  userRateLimits.clear();
}

/**
 * Prepends a standard 44-byte RIFF/WAVE PCM mono 16-bit header to raw linear16 PCM audio.
 */
export function pcm16ToWav(pcm: Buffer, sampleRate: number = VOICE_PREVIEW_SAMPLE_RATE): Buffer {
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
  const blockAlign = numChannels * (bitsPerSample / 8);
  const header = Buffer.alloc(44);

  header.write("RIFF", 0, 4, "ascii");
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8, 4, "ascii");
  header.write("fmt ", 12, 4, "ascii");
  header.writeUInt32LE(16, 16); // PCM subchunk size
  header.writeUInt16LE(1, 20); // AudioFormat = 1 (PCM)
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write("data", 36, 4, "ascii");
  header.writeUInt32LE(pcm.length, 40);

  return Buffer.concat([header, pcm]);
}

export type SpeakFn = (
  config: SarvamConfig,
  rate: 8000 | 16000,
  text: string,
  onPcm: (pcm: Buffer, firstChunk: boolean) => void,
  options?: {
    speaker?: string;
    languageCode?: string;
    timeoutMs?: number;
    requestId?: string;
    signal?: AbortSignal;
  }
) => TtsHandle;

export interface VoicePreviewDeps {
  env?: Partial<
    Pick<ServerEnv, "SARVAM_API_KEY" | "SARVAM_BASE_URL" | "SARVAM_STT_MODEL" | "SARVAM_LLM_MODEL">
  >;
  speak?: SpeakFn;
  now?: () => number;
}

export interface GenerateVoicePreviewInput {
  speakerId: string;
  languageCode: string;
  userId: string;
  deps?: VoicePreviewDeps;
}

export interface GenerateVoicePreviewResult {
  wav: Buffer;
  speakerId: ApprovedVoiceId;
  languageCode: PreviewLanguage;
  modelId: typeof VOICE_PREVIEW_MODEL_ID;
}

function isPreviewLanguage(value: string): value is PreviewLanguage {
  return (PREVIEW_LANGUAGES as readonly string[]).includes(value);
}

function isApprovedVoiceId(value: string): value is ApprovedVoiceId {
  return (APPROVED_VOICE_IDS as readonly string[]).includes(value);
}

function getCachedPreview(cacheKey: string, now: number): Buffer | null {
  const cached = previewCache.get(cacheKey);
  if (!cached) {
    return null;
  }
  if (cached.expiresAt <= now) {
    previewCache.delete(cacheKey);
    return null;
  }
  // Refresh LRU order on hit
  previewCache.delete(cacheKey);
  previewCache.set(cacheKey, cached);
  return cached.wav;
}

function setCachedPreview(cacheKey: string, wav: Buffer, now: number): void {
  if (previewCache.has(cacheKey)) {
    previewCache.delete(cacheKey);
  } else if (previewCache.size >= CACHE_MAX_ENTRIES) {
    // Evict expired entries first, otherwise evict oldest (LRU) entry
    for (const [key, entry] of previewCache.entries()) {
      if (entry.expiresAt <= now) {
        previewCache.delete(key);
      }
    }
    if (previewCache.size >= CACHE_MAX_ENTRIES) {
      const oldestKey = previewCache.keys().next().value;
      if (oldestKey !== undefined) {
        previewCache.delete(oldestKey);
      }
    }
  }

  previewCache.set(cacheKey, {
    wav,
    expiresAt: now + CACHE_TTL_MS,
  });
}

function enforceUserRateLimit(userId: string, now: number): void {
  const normalizedUserId = userId.trim();
  if (!normalizedUserId) {
    throw new ValidationError("userId is required for voice preview");
  }

  const existing = userRateLimits.get(normalizedUserId);
  if (!existing || existing.resetAt <= now) {
    if (userRateLimits.size >= RATE_LIMIT_MAX_USERS) {
      for (const [key, bucket] of userRateLimits.entries()) {
        if (bucket.resetAt <= now) {
          userRateLimits.delete(key);
        }
      }
      if (userRateLimits.size >= RATE_LIMIT_MAX_USERS) {
        const oldestKey = userRateLimits.keys().next().value;
        if (oldestKey !== undefined) {
          userRateLimits.delete(oldestKey);
        }
      }
    }
    userRateLimits.set(normalizedUserId, {
      count: 1,
      resetAt: now + RATE_LIMIT_WINDOW_MS,
    });
    return;
  }

  if (existing.count >= RATE_LIMIT_MAX_REQUESTS) {
    throw new RateLimitError("Too many voice preview requests. Please wait a minute and try again.");
  }

  existing.count += 1;
}

/** Collects one spoken line from Sarvam's streaming TTS as 16 kHz PCM. */
export async function synthesizePcm({
  config,
  text,
  speakerId,
  languageCode,
  speak: speakFn = speak,
}: {
  config: SarvamConfig;
  text: string;
  speakerId: string;
  languageCode: string;
  speak?: SpeakFn;
}): Promise<Buffer> {
  const chunks: Buffer[] = [];
  const IDLE_SETTLE_MS = 1200;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  let settledByIdle = false;

  try {
    let handle: TtsHandle | null = null;
    await new Promise<void>((resolve, reject) => {
      const clearIdle = () => {
        if (idleTimer) {
          clearTimeout(idleTimer);
          idleTimer = null;
        }
      };

      handle = speakFn(
        config,
        VOICE_PREVIEW_SAMPLE_RATE,
        text,
        (pcm) => {
          if (pcm.length > 0) {
            chunks.push(pcm);
            clearIdle();
            idleTimer = setTimeout(() => {
              settledByIdle = true;
              handle?.cancel("PREVIEW_COMPLETE");
              resolve();
            }, IDLE_SETTLE_MS);
          }
        },
        {
          speaker: speakerId,
          languageCode,
          timeoutMs: VOICE_PREVIEW_TIMEOUT_MS,
        }
      );

      handle.done.then(
        () => {
          clearIdle();
          resolve();
        },
        (err) => {
          clearIdle();
          if (settledByIdle || chunks.length > 0) {
            resolve();
          } else {
            reject(err);
          }
        }
      );
    });
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }
    logger.error("Voice preview TTS synthesis failed", {
      speakerId,
      languageCode,
      modelId: VOICE_PREVIEW_MODEL_ID,
      errorMessage: error instanceof Error ? error.message : String(error),
    });
    throw new BadGatewayError("Failed to synthesize voice preview from Sarvam TTS.");
  }

  const pcm = Buffer.concat(chunks);
  if (pcm.length === 0) {
    throw new BadGatewayError("Sarvam TTS returned empty audio for voice preview.");
  }
  return pcm;
}

/**
 * Generates (or returns cached) WAV audio preview for an approved Sarvam Bulbul v4 Flash voice.
 * Deduplicates concurrent in-flight requests and enforces per-user rate limits on uncached calls.
 */
export async function generateVoicePreview(
  input: GenerateVoicePreviewInput
): Promise<GenerateVoicePreviewResult> {
  const nowFn = input.deps?.now ?? Date.now;
  const now = nowFn();

  const trimmedLanguage = input.languageCode.trim();
  if (!isPreviewLanguage(trimmedLanguage)) {
    throw new ValidationError(
      `Unsupported preview language "${input.languageCode}". Supported languages: ${PREVIEW_LANGUAGES.join(", ")}.`
    );
  }
  const languageCode: PreviewLanguage = trimmedLanguage;

  const trimmedSpeakerId = input.speakerId.trim();
  if (!isApprovedVoiceId(trimmedSpeakerId)) {
    throw new ValidationError(
      `Voice "${trimmedSpeakerId}" is not an approved bulbul:v4-flash speaker. Approved voices: ${APPROVED_VOICE_IDS.join(", ")}.`
    );
  }
  const speakerId: ApprovedVoiceId = trimmedSpeakerId;

  const compatibility = validateTtsCompatibility({
    provider: "sarvam",
    modelId: VOICE_PREVIEW_MODEL_ID,
    voiceId: speakerId,
    languageCode,
    outputFormat: "linear16",
    sampleRate: VOICE_PREVIEW_SAMPLE_RATE,
  });
  if (!compatibility.compatible) {
    throw new ValidationError(compatibility.reason);
  }

  const cacheKey = `${speakerId}:${languageCode}:${VOICE_PREVIEW_MODEL_ID}`;
  const cachedWav = getCachedPreview(cacheKey, now);
  if (cachedWav) {
    return {
      wav: cachedWav,
      speakerId,
      languageCode,
      modelId: VOICE_PREVIEW_MODEL_ID,
    };
  }

  const inFlightKey = `${speakerId}:${languageCode}`;
  const existingInFlight = inFlightRequests.get(inFlightKey);
  if (existingInFlight) {
    return existingInFlight;
  }

  enforceUserRateLimit(input.userId, now);

  const env = input.deps?.env ?? getServerEnv();
  const apiKey = env.SARVAM_API_KEY?.trim();
  if (!apiKey) {
    throw new AppError("TTS_UNAVAILABLE", "Sarvam TTS is not configured on the server.", 503);
  }

  const sarvamConfig: SarvamConfig = {
    apiKey,
    baseUrl: env.SARVAM_BASE_URL ?? "https://api.sarvam.ai",
    sttModel: env.SARVAM_STT_MODEL ?? "saaras:v4",
    ttsModel: VOICE_PREVIEW_MODEL_ID,
    ttsSpeaker: speakerId,
    llmModel: env.SARVAM_LLM_MODEL ?? "sarvam-105b",
  };

  const speakFn = input.deps?.speak ?? speak;
  const sampleText = VOICE_PREVIEW_SAMPLE_TEXTS[languageCode];

  const promise = (async (): Promise<GenerateVoicePreviewResult> => {
    const pcm = await synthesizePcm({
      config: sarvamConfig,
      text: sampleText,
      speakerId,
      languageCode,
      speak: speakFn,
    });

    const wav = pcm16ToWav(pcm, VOICE_PREVIEW_SAMPLE_RATE);
    setCachedPreview(cacheKey, wav, nowFn());

    return {
      wav,
      speakerId,
      languageCode,
      modelId: VOICE_PREVIEW_MODEL_ID,
    };
  })().finally(() => {
    inFlightRequests.delete(inFlightKey);
  });

  inFlightRequests.set(inFlightKey, promise);
  return promise;
}
