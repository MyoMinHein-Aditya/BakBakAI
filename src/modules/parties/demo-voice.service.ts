/**
 * Speaks the fixed lines of the public demos with the same Sarvam TTS the product uses.
 * No sign-in, so it is bounded three ways: only configured lines, cached, and rate limited.
 */
import { getServerEnv, type ServerEnv } from "@/config/env";
import { AppError, NotFoundError, RateLimitError, ValidationError } from "@/lib/errors";
import type { SarvamConfig } from "@/modules/voice/sarvam";
import { validateTtsCompatibility } from "@/modules/voice/tts-compatibility";
import {
  pcm16ToWav,
  synthesizePcm,
  VOICE_PREVIEW_MODEL_ID,
  VOICE_PREVIEW_SAMPLE_RATE,
  type SpeakFn,
} from "@/modules/voices/voice-preview.service";
import { findSpokenLine } from "./script";

const CACHE_MAX_ENTRIES = 200;
const RATE_WINDOW_MS = 60_000;
const MAX_SYNTHESES_PER_WINDOW = 60;

const cache = new Map<string, Buffer>();
const inFlight = new Map<string, Promise<Buffer>>();
let recentSyntheses: number[] = [];

export interface DemoVoiceRequest {
  occasion: string;
  scenario: string;
  language: string;
  line: string;
}

export interface DemoVoiceDeps {
  env?: Pick<ServerEnv, "SARVAM_API_KEY" | "SARVAM_BASE_URL">;
  speak?: SpeakFn;
  now?: () => number;
}

export function isDemoVoiceAvailable(
  env: Pick<ServerEnv, "SARVAM_API_KEY"> = getServerEnv()
): boolean {
  return Boolean(env.SARVAM_API_KEY?.trim());
}

export function clearDemoVoiceCache(): void {
  cache.clear();
  inFlight.clear();
  recentSyntheses = [];
}

export async function getDemoVoiceAudio(
  request: DemoVoiceRequest,
  deps: DemoVoiceDeps = {}
): Promise<Buffer> {
  const line = findSpokenLine(request.occasion, request.scenario, request.language, request.line);
  if (!line) {
    throw new NotFoundError("That demo line does not exist.");
  }

  const key = [request.occasion, request.scenario, request.language, request.line].join("/");
  const cached = cache.get(key);
  if (cached) return cached;
  const pending = inFlight.get(key);
  if (pending) return pending;

  const env = deps.env ?? getServerEnv();
  const apiKey = env.SARVAM_API_KEY?.trim();
  if (!apiKey) {
    throw new AppError("TTS_UNAVAILABLE", "Voice is not configured on this server.", 503);
  }

  const compatibility = validateTtsCompatibility({
    provider: "sarvam",
    modelId: VOICE_PREVIEW_MODEL_ID,
    voiceId: line.voice,
    languageCode: line.languageCode,
    outputFormat: "linear16",
    sampleRate: VOICE_PREVIEW_SAMPLE_RATE,
  });
  if (!compatibility.compatible) {
    throw new ValidationError(compatibility.reason);
  }

  const now = (deps.now ?? Date.now)();
  recentSyntheses = recentSyntheses.filter((at) => now - at < RATE_WINDOW_MS);
  if (recentSyntheses.length >= MAX_SYNTHESES_PER_WINDOW) {
    throw new RateLimitError("The demo is busy. Please try again in a minute.");
  }
  recentSyntheses.push(now);

  const config: SarvamConfig = {
    apiKey,
    baseUrl: env.SARVAM_BASE_URL ?? "https://api.sarvam.ai",
    sttModel: "saaras:v4",
    llmModel: "sarvam-105b",
    ttsModel: VOICE_PREVIEW_MODEL_ID,
    ttsSpeaker: line.voice,
  };

  const promise = synthesizePcm({
    config,
    text: line.text,
    speakerId: line.voice,
    languageCode: line.languageCode,
    speak: deps.speak,
  })
    .then((pcm) => {
      const wav = pcm16ToWav(pcm, VOICE_PREVIEW_SAMPLE_RATE);
      if (cache.size >= CACHE_MAX_ENTRIES) {
        cache.delete(cache.keys().next().value!);
      }
      cache.set(key, wav);
      return wav;
    })
    .finally(() => inFlight.delete(key));

  inFlight.set(key, promise);
  return promise;
}
