import { Queue, type ConnectionOptions, type JobsOptions } from "bullmq";
import type Redis from "ioredis";
import { logger } from "@/lib/logger";
import { createRedisConnection, pingRedis } from "@/lib/redis";

export const PHASE1_QUEUE_NAMES = [
  "campaign-dispatch",
  "call-execution",
  "webhook-processing",
  "transcript-processing",
  "rsvp-processing",
  "export-processing",
] as const;

export const DEAD_LETTER_QUEUE_NAME = "dead-letter" as const;

export const ALL_QUEUE_NAMES = [...PHASE1_QUEUE_NAMES, DEAD_LETTER_QUEUE_NAME] as const;

export type Phase1QueueName = (typeof PHASE1_QUEUE_NAMES)[number];
export type QueueName = (typeof ALL_QUEUE_NAMES)[number];

export const DEFAULT_JOB_OPTIONS: Readonly<JobsOptions> = {
  attempts: 3,
  backoff: {
    type: "exponential",
    delay: 2000,
  },
  removeOnComplete: {
    count: 1000,
    age: 86_400,
  },
  removeOnFail: {
    count: 5000,
    age: 604_800,
  },
};

export const QUEUE_DEFAULT_JOB_OPTIONS: Record<QueueName, JobsOptions> = {
  "campaign-dispatch": { ...DEFAULT_JOB_OPTIONS, attempts: 3 },
  "call-execution": { ...DEFAULT_JOB_OPTIONS, attempts: 3 },
  "webhook-processing": {
    ...DEFAULT_JOB_OPTIONS,
    attempts: 5,
    backoff: { type: "exponential", delay: 1000 },
  },
  "transcript-processing": { ...DEFAULT_JOB_OPTIONS, attempts: 3 },
  "rsvp-processing": { ...DEFAULT_JOB_OPTIONS, attempts: 3 },
  "export-processing": { ...DEFAULT_JOB_OPTIONS, attempts: 2 },
  "dead-letter": {
    attempts: 1,
    removeOnComplete: false,
    removeOnFail: false,
  },
};

export interface QueueCounts {
  waiting: number;
  active: number;
  delayed: number;
  failed: number;
  completed: number;
}

export interface QueueHealthEntry {
  name: QueueName;
  ok: boolean;
  counts?: QueueCounts;
  error?: string;
}

export interface QueuesHealthReport {
  ok: boolean;
  prefix: string;
  redisOk: boolean;
  queues: QueueHealthEntry[];
  error?: string;
}

const queueRegistry = new Map<QueueName, Queue>();
let queueRedisConnection: Redis | null = null;

/**
 * Returns the environment-isolated BullMQ Redis key prefix: `bakbak:{NODE_ENV}:bull`.
 */
export function getQueuePrefix(nodeEnv?: string): string {
  const env = (nodeEnv ?? process.env.NODE_ENV ?? "development").trim() || "development";
  return `bakbak:${env}:bull`;
}

/**
 * Builds a deterministic, BullMQ-safe jobId from ordered parts.
 * BullMQ forbids ':' inside custom jobIds, so ':' and whitespace are normalized.
 */
export function buildJobId(...parts: Array<string | number>): string {
  if (parts.length === 0) {
    throw new Error("buildJobId requires at least one part");
  }

  const normalized = parts.map((part) => {
    const raw = String(part).trim();
    if (raw.length === 0) {
      throw new Error("buildJobId parts must be non-empty");
    }
    return raw.replace(/[:\s]+/g, "_");
  });

  return normalized.join("-");
}

/**
 * Builds a deterministic idempotency key for PostgreSQL/provider deduplication
 * (e.g. `bakbak:{callJobId}:{attemptNo}`).
 */
export function buildIdempotencyKey(...parts: Array<string | number>): string {
  if (parts.length === 0) {
    throw new Error("buildIdempotencyKey requires at least one part");
  }

  const normalized = parts.map((part) => {
    const raw = String(part).trim();
    if (raw.length === 0) {
      throw new Error("buildIdempotencyKey parts must be non-empty");
    }
    return raw;
  });

  return `bakbak:${normalized.join(":")}`;
}

function getQueueConnection(): Redis {
  if (queueRedisConnection && queueRedisConnection.status !== "end") {
    return queueRedisConnection;
  }
  queueRedisConnection = createRedisConnection({
    lazyConnect: true,
    connectionName: "bakbak-bullmq-queues",
    enableOfflineQueue: false,
  });
  return queueRedisConnection;
}

/**
 * Lazily returns (and caches) a BullMQ Queue instance for the given registered queue name.
 */
export function getQueue(name: QueueName): Queue {
  const existing = queueRegistry.get(name);
  if (existing) {
    return existing;
  }

  const queue = new Queue(name, {
    connection: getQueueConnection() as unknown as ConnectionOptions,
    prefix: getQueuePrefix(),
    defaultJobOptions: QUEUE_DEFAULT_JOB_OPTIONS[name],
  });

  queue.on("error", (err: Error) => {
    logger.error("BullMQ queue error", {
      queue: name,
      error: err.message,
    });
  });

  queueRegistry.set(name, queue);
  return queue;
}

/**
 * Initializes and returns all registered queues (6 Phase 1 queues + dead-letter).
 */
export function getAllQueues(): Queue[] {
  return ALL_QUEUE_NAMES.map((name) => getQueue(name));
}

/**
 * Checks Redis connectivity and gathers job counts for all registered queues.
 * Handles unavailable Redis gracefully without throwing.
 */
export async function getQueuesHealth(): Promise<QueuesHealthReport> {
  const prefix = getQueuePrefix();
  const redisHealth = await pingRedis();

  if (!redisHealth.ok) {
    return {
      ok: false,
      prefix,
      redisOk: false,
      error: redisHealth.error ?? "Redis unavailable",
      queues: ALL_QUEUE_NAMES.map((name) => ({
        name,
        ok: false,
        error: redisHealth.error ?? "Redis unavailable",
      })),
    };
  }

  const entries = await Promise.all(
    ALL_QUEUE_NAMES.map(async (name): Promise<QueueHealthEntry> => {
      try {
        const queue = getQueue(name);
        const counts = await queue.getJobCounts(
          "waiting",
          "active",
          "delayed",
          "failed",
          "completed"
        );
        return {
          name,
          ok: true,
          counts: {
            waiting: counts.waiting ?? 0,
            active: counts.active ?? 0,
            delayed: counts.delayed ?? 0,
            failed: counts.failed ?? 0,
            completed: counts.completed ?? 0,
          },
        };
      } catch (err) {
        return {
          name,
          ok: false,
          error: err instanceof Error ? err.message : "Failed to inspect queue",
        };
      }
    })
  );

  return {
    ok: entries.every((entry) => entry.ok),
    prefix,
    redisOk: true,
    queues: entries,
  };
}

/**
 * Gracefully closes all instantiated BullMQ Queue instances and the queue Redis connection.
 */
export async function closeQueues(): Promise<void> {
  const queues = Array.from(queueRegistry.values());
  queueRegistry.clear();

  await Promise.allSettled(queues.map((queue) => queue.close()));

  if (queueRedisConnection && queueRedisConnection.status !== "end") {
    try {
      if (queueRedisConnection.status === "wait") {
        queueRedisConnection.disconnect(false);
      } else {
        await queueRedisConnection.quit();
      }
    } catch {
      queueRedisConnection.disconnect(false);
    }
  }
  queueRedisConnection = null;
}
