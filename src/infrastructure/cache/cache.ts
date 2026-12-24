import { logger } from "@/shared/logging/logger";
import { getRedisConnection } from "@/infrastructure/cache/redis";

/**
 * Tenant-isolated cache key builders.
 * PostgreSQL remains the source of truth; Redis is strictly a performance layer.
 */
export const cacheKeys = {
  userDashboard: (userId: string) => `bakbak:user:${userId}:dashboard`,
  userEvents: (userId: string) => `bakbak:user:${userId}:events`,
  eventSummary: (eventId: string) => `bakbak:event:${eventId}:summary`,
} as const;

export async function getCachedJson<T>(key: string): Promise<T | null> {
  try {
    const client = getRedisConnection();
    const raw = await client.get(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch (err) {
    logger.warn("Redis cache read skipped (unavailable)", {
      key,
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

export async function setCachedJson<T>(
  key: string,
  value: T,
  ttlSeconds = 30
): Promise<void> {
  try {
    const client = getRedisConnection();
    await client.set(key, JSON.stringify(value), "EX", Math.max(1, ttlSeconds));
  } catch (err) {
    logger.warn("Redis cache write skipped (unavailable)", {
      key,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

export async function invalidateCacheKeys(keys: string[]): Promise<void> {
  const unique = Array.from(new Set(keys.filter((k) => k.length > 0)));
  if (unique.length === 0) return;
  try {
    const client = getRedisConnection();
    await client.del(...unique);
  } catch (err) {
    logger.warn("Redis cache invalidation skipped (unavailable)", {
      count: unique.length,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}
