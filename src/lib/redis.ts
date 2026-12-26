import Redis, { type RedisOptions } from "ioredis";
import { logger } from "@/lib/logger";

export interface RedisHealthResult {
  ok: boolean;
  latencyMs?: number;
  error?: string;
}

export interface CreateRedisConnectionOptions {
  url?: string;
  lazyConnect?: boolean;
  connectionName?: string;
  enableOfflineQueue?: boolean;
}

const trackedConnections = new Set<Redis>();
let sharedConnection: Redis | null = null;

/**
 * Resolves the Redis connection URL from explicit override or process.env.REDIS_URL.
 * Does not eagerly invoke getServerEnv() so build-time imports never fail without secrets.
 */
export function getRedisUrl(overrideUrl?: string): string {
  const url = overrideUrl ?? process.env.REDIS_URL;
  if (!url || url.trim().length === 0) {
    throw new Error("REDIS_URL is not configured");
  }
  return url.trim();
}

/**
 * Builds BullMQ-compatible ioredis options:
 * - maxRetriesPerRequest: null (required by BullMQ blocking commands)
 * - enableReadyCheck: false (avoids READY check stalls on managed/serverless Redis)
 * - lazyConnect: true by default so connections are opened on demand
 */
export function buildRedisOptions(options?: CreateRedisConnectionOptions): RedisOptions {
  return {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
    lazyConnect: options?.lazyConnect ?? true,
    connectionName: options?.connectionName,
    ...(options?.enableOfflineQueue !== undefined
      ? { enableOfflineQueue: options.enableOfflineQueue }
      : {}),
    retryStrategy(times: number): number {
      return Math.min(times * 200, 5000);
    },
  };
}

/**
 * Creates a tracked ioredis connection with error handling attached so
 * transient Redis outages do not trigger unhandled 'error' event crashes.
 */
export function createRedisConnection(options?: CreateRedisConnectionOptions): Redis {
  const url = getRedisUrl(options?.url);
  const client = new Redis(url, buildRedisOptions(options));
  const label = options?.connectionName ?? "bakbak-redis";

  client.on("error", (err: Error) => {
    logger.error("Redis connection error", {
      connectionName: label,
      error: err.message,
    });
  });

  client.on("end", () => {
    trackedConnections.delete(client);
    if (sharedConnection === client) {
      sharedConnection = null;
    }
  });

  trackedConnections.add(client);
  return client;
}

/**
 * Returns the process-wide shared ioredis singleton for lightweight commands
 * (e.g., health checks, rate-limit lookups).
 */
export function getRedisConnection(): Redis {
  if (sharedConnection && sharedConnection.status !== "end") {
    return sharedConnection;
  }
  sharedConnection = createRedisConnection({
    lazyConnect: true,
    connectionName: "bakbak-shared",
  });
  return sharedConnection;
}

/**
 * Performs a bounded-timeout PING health check against Redis.
 * Never throws; returns `{ ok: false, error }` when Redis is unavailable or unconfigured.
 */
export async function pingRedis(client?: Redis, timeoutMs = 2000): Promise<RedisHealthResult> {
  const start = Date.now();
  let target: Redis;

  try {
    target = client ?? getRedisConnection();
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Failed to initialize Redis client",
    };
  }

  let timer: ReturnType<typeof setTimeout> | undefined;

  try {
    const response = await Promise.race([
      target.ping(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`Redis PING timed out after ${timeoutMs}ms`));
        }, timeoutMs);
      }),
    ]);

    const latencyMs = Date.now() - start;
    if (response !== "PONG") {
      return {
        ok: false,
        latencyMs,
        error: `Unexpected PING response: ${String(response)}`,
      };
    }

    return { ok: true, latencyMs };
  } catch (err) {
    if (!client && sharedConnection === target && target.status !== "ready") {
      target.disconnect(false);
      sharedConnection = null;
    }
    return {
      ok: false,
      latencyMs: Date.now() - start,
      error: err instanceof Error ? err.message : "Redis PING failed",
    };
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

async function closeSingleConnection(client: Redis): Promise<void> {
  if (client.status === "end") {
    return;
  }

  if (client.status === "wait" || client.status === "reconnecting") {
    client.disconnect(false);
    return;
  }

  try {
    await Promise.race([
      client.quit(),
      new Promise<void>((resolve) => {
        setTimeout(() => {
          client.disconnect(false);
          resolve();
        }, 2000);
      }),
    ]);
  } catch {
    client.disconnect(false);
  }
}

/**
 * Gracefully closes all tracked ioredis connections (including the shared singleton).
 */
export async function closeRedisConnections(): Promise<void> {
  const connections = Array.from(trackedConnections);
  trackedConnections.clear();
  sharedConnection = null;

  await Promise.allSettled(connections.map((client) => closeSingleConnection(client)));
}
