import { createHash } from "node:crypto";
import { getRedisConnection } from "@/lib/redis";
import type { SampleRate } from "@/modules/voice/audio";
import type { RedisCacheClient } from "@/modules/voice/context-cache";

export interface TtsAudioCacheKeyInput {
  text: string;
  languageCode: string;
  ttsModel: string;
  speaker: string;
  sampleRate: SampleRate;
  format?: "pcm_s16le";
  pace?: number;
}

export interface TtsAudioCacheEntry {
  key: string;
  pcm: Buffer;
  bytes: number;
  durationMs: number;
  createdAt: number;
  expiresAt: number;
}

export interface TtsAudioCacheStats {
  entries: number;
  totalBytes: number;
  hits: number;
  misses: number;
  savedTtsRequests: number;
  savedLatencyMs: number;
  hitRatio: number;
}

const TTS_AUDIO_REDIS_PREFIX = "bakbak:tts-audio:v1:";
const DEFAULT_TTS_CACHE_TTL_SECONDS = 3600;
const DEFAULT_MAX_ENTRIES = 50;
const DEFAULT_MAX_TOTAL_BYTES = 24 * 1024 * 1024; // 24 MB cap
const DEFAULT_MAX_SINGLE_ENTRY_BYTES = 2 * 1024 * 1024; // 2 MB cap per clip (~65s @ 16kHz)
const DEFAULT_REDIS_TIMEOUT_MS = 200;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`Redis TTS cache op timed out after ${ms}ms`)), ms);
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

/**
 * Computes a deterministic SHA-256 cache key for completed TTS audio.
 * Includes exact normalized text (preserving dynamic guest/event names),
 * language, model, speaker, voice configuration (pace), format, and sample rate.
 */
export function buildTtsAudioCacheKey(input: TtsAudioCacheKeyInput): string {
  const normalizedText = input.text.trim().replace(/\s+/g, " ");
  const canonical = JSON.stringify({
    text: normalizedText,
    languageCode: input.languageCode || "hi-IN",
    ttsModel: input.ttsModel,
    speaker: input.speaker,
    sampleRate: input.sampleRate,
    format: input.format ?? "pcm_s16le",
    pace: input.pace ?? 1.0,
  });
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

export class TtsAudioCache {
  private readonly store = new Map<string, TtsAudioCacheEntry>();
  private totalBytes = 0;
  private hits = 0;
  private misses = 0;
  private savedTtsRequests = 0;
  private savedLatencyMs = 0;

  constructor(
    private readonly options: {
      maxEntries?: number;
      maxTotalBytes?: number;
      ttlSeconds?: number;
      clientProvider?: () => RedisCacheClient | null;
    } = {}
  ) {}

  private get maxEntries(): number {
    return this.options.maxEntries ?? DEFAULT_MAX_ENTRIES;
  }

  private get maxTotalBytes(): number {
    return this.options.maxTotalBytes ?? DEFAULT_MAX_TOTAL_BYTES;
  }

  private get ttlSeconds(): number {
    return this.options.ttlSeconds ?? DEFAULT_TTS_CACHE_TTL_SECONDS;
  }

  private getRedis(): RedisCacheClient | null {
    if (this.options.clientProvider) return this.options.clientProvider();
    if (!process.env.REDIS_URL?.trim()) return null;
    return getRedisConnection();
  }

  private evictIfNeeded(incomingBytes: number): void {
    const now = Date.now();
    for (const [k, v] of this.store.entries()) {
      if (v.expiresAt <= now) {
        this.totalBytes -= v.bytes;
        this.store.delete(k);
      }
    }
    while (
      this.store.size >= this.maxEntries ||
      (this.totalBytes + incomingBytes > this.maxTotalBytes && this.store.size > 0)
    ) {
      const oldest = this.store.keys().next().value;
      if (oldest === undefined) break;
      const entry = this.store.get(oldest);
      if (entry) this.totalBytes -= entry.bytes;
      this.store.delete(oldest);
    }
  }

  async get(input: TtsAudioCacheKeyInput): Promise<TtsAudioCacheEntry | null> {
    const key = buildTtsAudioCacheKey(input);
    const now = Date.now();
    const mem = this.store.get(key);
    if (mem) {
      if (mem.expiresAt > now) {
        this.hits += 1;
        this.savedTtsRequests += 1;
        return mem;
      }
      this.totalBytes -= mem.bytes;
      this.store.delete(key);
    }

    const redis = this.getRedis();
    if (redis) {
      try {
        const b64 = await withTimeout(
          redis.get(`${TTS_AUDIO_REDIS_PREFIX}${key}`),
          DEFAULT_REDIS_TIMEOUT_MS
        );
        if (b64) {
          const pcm = Buffer.from(b64, "base64");
          if (pcm.length > 0 && pcm.length <= DEFAULT_MAX_SINGLE_ENTRY_BYTES) {
            const entry: TtsAudioCacheEntry = {
              key,
              pcm,
              bytes: pcm.length,
              durationMs: Math.round((pcm.length / (input.sampleRate * 2)) * 1000),
              createdAt: now,
              expiresAt: now + this.ttlSeconds * 1000,
            };
            this.evictIfNeeded(entry.bytes);
            this.store.set(key, entry);
            this.totalBytes += entry.bytes;
            this.hits += 1;
            this.savedTtsRequests += 1;
            return entry;
          }
        }
      } catch {
        /* ignore Redis failure, treat as miss */
      }
    }

    this.misses += 1;
    return null;
  }

  /**
   * Stores ONLY complete, non-empty, successfully finished TTS audio.
   * Never call for partial, cancelled, or timed-out streams.
   */
  async set(input: TtsAudioCacheKeyInput, pcm: Buffer): Promise<boolean> {
    if (!pcm || pcm.length === 0 || pcm.length > DEFAULT_MAX_SINGLE_ENTRY_BYTES) {
      return false;
    }
    const key = buildTtsAudioCacheKey(input);
    const now = Date.now();
    const existing = this.store.get(key);
    if (existing) {
      this.totalBytes -= existing.bytes;
      this.store.delete(key);
    }
    this.evictIfNeeded(pcm.length);
    const copy = Buffer.from(pcm);
    const entry: TtsAudioCacheEntry = {
      key,
      pcm: copy,
      bytes: copy.length,
      durationMs: Math.round((copy.length / (input.sampleRate * 2)) * 1000),
      createdAt: now,
      expiresAt: now + this.ttlSeconds * 1000,
    };
    this.store.set(key, entry);
    this.totalBytes += entry.bytes;

    const redis = this.getRedis();
    if (redis) {
      try {
        await withTimeout(
          redis.set(
            `${TTS_AUDIO_REDIS_PREFIX}${key}`,
            copy.toString("base64"),
            "EX",
            this.ttlSeconds
          ),
          DEFAULT_REDIS_TIMEOUT_MS
        );
      } catch {
        /* L1 memory cache still holds the entry */
      }
    }
    return true;
  }

  recordSavedLatency(ms: number): void {
    if (Number.isFinite(ms) && ms > 0) {
      this.savedLatencyMs += ms;
    }
  }

  getStats(): TtsAudioCacheStats {
    const total = this.hits + this.misses;
    return {
      entries: this.store.size,
      totalBytes: this.totalBytes,
      hits: this.hits,
      misses: this.misses,
      savedTtsRequests: this.savedTtsRequests,
      savedLatencyMs: Math.round(this.savedLatencyMs * 100) / 100,
      hitRatio: total > 0 ? Math.round((this.hits / total) * 1000) / 1000 : 0,
    };
  }

  clearForTest(): void {
    this.store.clear();
    this.totalBytes = 0;
    this.hits = 0;
    this.misses = 0;
    this.savedTtsRequests = 0;
    this.savedLatencyMs = 0;
  }
}

export const sharedTtsAudioCache = new TtsAudioCache();
