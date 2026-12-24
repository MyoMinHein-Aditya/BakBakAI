import { AppError } from "@/shared/errors/errors";
import { logger } from "@/shared/logging/logger";
import { getRedisConnection } from "@/infrastructure/cache/redis";

export interface RateLimitOptions {
  /** Logical bucket name (e.g., "auth-login", "campaign-start", "data-reset"). */
  bucket: string;
  /** Caller identifier (e.g., userId or client IP). */
  identifier: string;
  /** Maximum requests allowed within the window. */
  limit: number;
  /** Window duration in seconds. */
  windowSeconds: number;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  limit: number;
  resetSeconds: number;
}

/**
 * Extracts a safe client identifier (first IP in x-forwarded-for or fallback).
 */
export function getClientIp(request: Request): string {
  const xff = request.headers.get("x-forwarded-for");
  if (xff) {
    const first = xff.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = request.headers.get("x-real-ip")?.trim();
  return realIp || "unknown";
}

/**
 * Redis-backed fixed-window rate limiter.
 * Fails open if Redis is temporarily unreachable so transient cache outages
 * do not lock out legitimate authenticated users.
 */
export async function checkRateLimit(options: RateLimitOptions): Promise<RateLimitResult> {
  const key = `bakbak:rl:${options.bucket}:${options.identifier}`;
  try {
    const client = getRedisConnection();
    const count = await client.incr(key);
    if (count === 1) {
      await client.expire(key, options.windowSeconds);
    }
    const ttl = await client.ttl(key);
    const resetSeconds = ttl > 0 ? ttl : options.windowSeconds;
    return {
      allowed: count <= options.limit,
      remaining: Math.max(0, options.limit - count),
      limit: options.limit,
      resetSeconds,
    };
  } catch (err) {
    logger.warn("Rate limit check skipped (Redis unavailable)", {
      bucket: options.bucket,
      error: err instanceof Error ? err.message : String(err),
    });
    return {
      allowed: true,
      remaining: options.limit,
      limit: options.limit,
      resetSeconds: options.windowSeconds,
    };
  }
}

export async function enforceRateLimit(options: RateLimitOptions): Promise<void> {
  const result = await checkRateLimit(options);
  if (!result.allowed) {
    throw new AppError(
      "RATE_LIMITED",
      `Too many requests. Please try again in ${result.resetSeconds} seconds.`,
      429,
      { retryAfterSeconds: result.resetSeconds }
    );
  }
}
