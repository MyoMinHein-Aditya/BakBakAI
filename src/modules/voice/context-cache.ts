import { getRedisConnection } from "@/lib/redis";
import type { CallRecord } from "@/modules/voice/session";

export interface RedisCacheClient {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, expiryMode: "EX", time: number): Promise<unknown>;
}

export interface CachedCallContext {
  version: string;
  callSid: string;
  organizationId: string | null;
  eventId: string;
  campaignId: string;
  record: CallRecord;
  cachedAt: string;
}

export interface CachedEventContext<T = unknown> {
  version: string;
  eventId: string;
  data: T;
  cachedAt: string;
}

export interface ContextCacheStats {
  hits: number;
  misses: number;
  memoryHits: number;
  redisHits: number;
  invalidations: number;
  hitRatio: number;
}

const CALL_CTX_PREFIX = "bakbak:call-ctx:v1:";
const EVENT_CTX_PREFIX = "bakbak:event-ctx:v1:";
const EVENT_VER_PREFIX = "bakbak:event-ver:v1:";
const DEFAULT_CALL_CTX_TTL_SECONDS = 900;
const DEFAULT_EVENT_VER_TTL_SECONDS = 3600;
const DEFAULT_MEMORY_TTL_MS = 300_000;
const DEFAULT_MAX_MEMORY_ENTRIES = 200;
const DEFAULT_REDIS_OP_TIMEOUT_MS = 250;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`Redis op timed out after ${ms}ms`)), ms);
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

export class CallContextCache {
  private readonly memCallCtx = new Map<string, { value: CachedCallContext; expiresAt: number }>();
  private readonly memEventCtx = new Map<string, { value: CachedEventContext; expiresAt: number }>();
  private readonly memEventVersions = new Map<string, string>();
  private stats = { hits: 0, misses: 0, memoryHits: 0, redisHits: 0, invalidations: 0 };

  constructor(
    private readonly clientProvider: () => RedisCacheClient | null = () => {
      if (!process.env.REDIS_URL?.trim()) return null;
      return getRedisConnection();
    },
    private readonly timeoutMs = DEFAULT_REDIS_OP_TIMEOUT_MS
  ) {}

  getStats(): ContextCacheStats {
    const total = this.stats.hits + this.stats.misses;
    return {
      ...this.stats,
      hitRatio: total > 0 ? Math.round((this.stats.hits / total) * 1000) / 1000 : 0,
    };
  }

  clearMemoryForTest(): void {
    this.memCallCtx.clear();
    this.memEventCtx.clear();
    this.memEventVersions.clear();
    this.stats = { hits: 0, misses: 0, memoryHits: 0, redisHits: 0, invalidations: 0 };
  }

  private setMem<V>(map: Map<string, { value: V; expiresAt: number }>, key: string, value: V, ttlMs = DEFAULT_MEMORY_TTL_MS): void {
    if (map.size >= DEFAULT_MAX_MEMORY_ENTRIES) {
      const oldestKey = map.keys().next().value;
      if (oldestKey !== undefined) map.delete(oldestKey);
    }
    map.set(key, { value, expiresAt: Date.now() + ttlMs });
  }

  private async isVersionStale(eventId: string, version: string, client: RedisCacheClient | null): Promise<boolean> {
    const memVer = this.memEventVersions.get(eventId);
    if (memVer && memVer !== version) return true;
    if (!client) return false;
    const redisVer = await withTimeout(client.get(`${EVENT_VER_PREFIX}${eventId}`), this.timeoutMs);
    if (redisVer) {
      this.memEventVersions.set(eventId, redisVer);
      if (redisVer !== version) return true;
    }
    return false;
  }

  async setEventContext<T>(
    eventId: string,
    version: string,
    data: T,
    ttlSeconds = DEFAULT_CALL_CTX_TTL_SECONDS
  ): Promise<boolean> {
    const payload: CachedEventContext<T> = {
      version,
      eventId,
      data,
      cachedAt: new Date().toISOString(),
    };
    this.memEventVersions.set(eventId, version);
    this.setMem(this.memEventCtx, eventId, payload, Math.min(ttlSeconds * 1000, DEFAULT_MEMORY_TTL_MS));
    const client = this.clientProvider();
    if (!client) return true;
    try {
      await withTimeout(
        client.set(`${EVENT_CTX_PREFIX}${eventId}`, JSON.stringify(payload), "EX", ttlSeconds),
        this.timeoutMs
      );
      return true;
    } catch {
      return true; // L1 memory cache succeeded
    }
  }

  async getEventContext<T>(eventId: string): Promise<CachedEventContext<T> | null> {
    const client = this.clientProvider();
    const mem = this.memEventCtx.get(eventId);
    if (mem && mem.expiresAt > Date.now()) {
      try {
        if (!(await this.isVersionStale(eventId, mem.value.version, client))) {
          this.stats.hits += 1;
          this.stats.memoryHits += 1;
          return mem.value as CachedEventContext<T>;
        }
      } catch {
        /* fall through */
      }
      this.memEventCtx.delete(eventId);
    }

    if (!client) {
      this.stats.misses += 1;
      return null;
    }
    try {
      const raw = await withTimeout(client.get(`${EVENT_CTX_PREFIX}${eventId}`), this.timeoutMs);
      if (!raw) {
        this.stats.misses += 1;
        return null;
      }
      const parsed = JSON.parse(raw) as CachedEventContext<T>;
      if (!parsed || parsed.eventId !== eventId || !parsed.version) {
        this.stats.misses += 1;
        return null;
      }
      if (await this.isVersionStale(eventId, parsed.version, client)) {
        this.stats.misses += 1;
        return null;
      }
      this.setMem(this.memEventCtx, eventId, parsed);
      this.stats.hits += 1;
      this.stats.redisHits += 1;
      return parsed;
    } catch {
      this.stats.misses += 1;
      return null;
    }
  }

  async setCallContext(
    ctx: Omit<CachedCallContext, "cachedAt">,
    ttlSeconds = DEFAULT_CALL_CTX_TTL_SECONDS
  ): Promise<boolean> {
    const payload: CachedCallContext = {
      ...ctx,
      cachedAt: new Date().toISOString(),
    };
    this.setMem(this.memCallCtx, ctx.callSid, payload, Math.min(ttlSeconds * 1000, DEFAULT_MEMORY_TTL_MS));
    const client = this.clientProvider();
    if (!client) return false;
    try {
      await withTimeout(
        client.set(`${CALL_CTX_PREFIX}${ctx.callSid}`, JSON.stringify(payload), "EX", ttlSeconds),
        this.timeoutMs
      );
      return true;
    } catch {
      return false;
    }
  }

  async getCallContext(
    callSid: string,
    expectedScope?: { eventId?: string; organizationId?: string | null }
  ): Promise<CachedCallContext | null> {
    const client = this.clientProvider();
    const mem = this.memCallCtx.get(callSid);
    if (mem && mem.expiresAt > Date.now()) {
      const parsed = mem.value;
      const scopeOk =
        (!expectedScope?.eventId || parsed.eventId === expectedScope.eventId) &&
        (expectedScope?.organizationId === undefined || parsed.organizationId === expectedScope.organizationId);
      if (scopeOk) {
        try {
          if (!(await this.isVersionStale(parsed.eventId, parsed.version, client))) {
            this.stats.hits += 1;
            this.stats.memoryHits += 1;
            return parsed;
          }
        } catch {
          /* fall through */
        }
      }
      this.memCallCtx.delete(callSid);
    }

    if (!client) {
      this.stats.misses += 1;
      return null;
    }
    try {
      const raw = await withTimeout(client.get(`${CALL_CTX_PREFIX}${callSid}`), this.timeoutMs);
      if (!raw) {
        this.stats.misses += 1;
        return null;
      }
      const parsed = JSON.parse(raw) as CachedCallContext;
      if (!parsed || parsed.callSid !== callSid || !parsed.record?.attemptId) {
        this.stats.misses += 1;
        return null;
      }
      // Tenant/campaign isolation check: never serve another event or organization's context.
      if (expectedScope?.eventId && parsed.eventId !== expectedScope.eventId) {
        this.stats.misses += 1;
        return null;
      }
      if (
        expectedScope?.organizationId !== undefined &&
        parsed.organizationId !== expectedScope.organizationId
      ) {
        this.stats.misses += 1;
        return null;
      }
      // Check event invalidation version if present.
      if (await this.isVersionStale(parsed.eventId, parsed.version, client)) {
        this.stats.misses += 1;
        return null;
      }
      this.setMem(this.memCallCtx, callSid, parsed);
      this.stats.hits += 1;
      this.stats.redisHits += 1;
      return parsed;
    } catch {
      this.stats.misses += 1;
      return null;
    }
  }

  /**
   * Invalidates all cached call contexts and event metadata for an event by bumping its version marker.
   * Any cached context whose `version` does not match the bumped marker is treated as stale.
   */
  async invalidateEvent(eventId: string, newVersion = String(Date.now())): Promise<boolean> {
    this.stats.invalidations += 1;
    this.memEventVersions.set(eventId, newVersion);
    this.memEventCtx.delete(eventId);
    for (const [k, v] of this.memCallCtx.entries()) {
      if (v.value.eventId === eventId) {
        this.memCallCtx.delete(k);
      }
    }
    const client = this.clientProvider();
    if (!client) return true;
    try {
      await withTimeout(
        client.set(`${EVENT_VER_PREFIX}${eventId}`, newVersion, "EX", DEFAULT_EVENT_VER_TTL_SECONDS),
        this.timeoutMs
      );
      return true;
    } catch {
      return false;
    }
  }
}

export const sharedCallContextCache = new CallContextCache();
