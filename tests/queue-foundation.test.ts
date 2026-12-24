import { afterEach, describe, expect, it } from "vitest";
import { buildRedisOptions, closeRedisConnections, pingRedis } from "@/infrastructure/cache/redis";
import { startWorkerHealthServer, type WorkerHealthController } from "@/workers/health";
import { WORKER_CONCURRENCY } from "@/workers/index";
import {
  ALL_QUEUE_NAMES,
  buildIdempotencyKey,
  buildJobId,
  closeQueues,
  DEAD_LETTER_QUEUE_NAME,
  DEFAULT_JOB_OPTIONS,
  getQueuePrefix,
  getQueuesHealth,
  PHASE1_QUEUE_NAMES,
  QUEUE_DEFAULT_JOB_OPTIONS,
} from "@/infrastructure/queue/queues";

describe("Phase 1 Queue & Redis Foundation", () => {
  const originalRedisUrl = process.env.REDIS_URL;
  let healthController: WorkerHealthController | null = null;

  afterEach(async () => {
    if (healthController) {
      await healthController.close();
      healthController = null;
    }
    await closeQueues();
    await closeRedisConnections();

    if (originalRedisUrl === undefined) {
      delete process.env.REDIS_URL;
    } else {
      process.env.REDIS_URL = originalRedisUrl;
    }
  });

  it("registers all 6 Phase 1 queues plus dead-letter", () => {
    expect(PHASE1_QUEUE_NAMES).toEqual([
      "campaign-dispatch",
      "call-execution",
      "webhook-processing",
      "transcript-processing",
      "rsvp-processing",
      "export-processing",
    ]);
    expect(DEAD_LETTER_QUEUE_NAME).toBe("dead-letter");
    expect(ALL_QUEUE_NAMES).toHaveLength(7);
    expect(ALL_QUEUE_NAMES).toContain("dead-letter");
  });

  it("builds environment-isolated BullMQ prefixes", () => {
    expect(getQueuePrefix("development")).toBe("bakbak:development:bull");
    expect(getQueuePrefix("test")).toBe("bakbak:test:bull");
    expect(getQueuePrefix("production")).toBe("bakbak:production:bull");
  });

  it("builds deterministic BullMQ-safe jobIds and idempotency keys", () => {
    const jobId1 = buildJobId("call", "job:123", 1);
    const jobId2 = buildJobId("call", "job:123", 1);

    expect(jobId1).toBe("call-job_123-1");
    expect(jobId1).toBe(jobId2);
    expect(jobId1).not.toContain(":");

    expect(buildIdempotencyKey("job-123", 2)).toBe("bakbak:job-123:2");
    expect(() => buildJobId()).toThrow(/at least one part/);
    expect(() => buildJobId("valid", "   ")).toThrow(/non-empty/);
    expect(() => buildIdempotencyKey("")).toThrow(/non-empty/);
  });

  it("enforces bounded retry/backoff defaults and passive dead-letter options", () => {
    expect(DEFAULT_JOB_OPTIONS.attempts).toBe(3);
    expect(DEFAULT_JOB_OPTIONS.backoff).toEqual({
      type: "exponential",
      delay: 2000,
    });

    for (const queueName of PHASE1_QUEUE_NAMES) {
      const opts = QUEUE_DEFAULT_JOB_OPTIONS[queueName];
      expect(opts.attempts).toBeGreaterThanOrEqual(2);
      expect(opts.attempts).toBeLessThanOrEqual(5);
      expect(opts.backoff).toBeDefined();
      expect(WORKER_CONCURRENCY[queueName]).toBeGreaterThan(0);
    }

    expect(QUEUE_DEFAULT_JOB_OPTIONS["dead-letter"].attempts).toBe(1);
  });

  it("configures BullMQ-compatible ioredis options", () => {
    const opts = buildRedisOptions({ connectionName: "test-conn" });
    expect(opts.maxRetriesPerRequest).toBeNull();
    expect(opts.enableReadyCheck).toBe(false);
    expect(opts.lazyConnect).toBe(true);
    expect(opts.connectionName).toBe("test-conn");
  });

  it("handles missing or unreachable Redis gracefully without throwing", async () => {
    delete process.env.REDIS_URL;
    const unconfiguredPing = await pingRedis();
    expect(unconfiguredPing.ok).toBe(false);
    expect(unconfiguredPing.error).toMatch(/REDIS_URL/);

    const unconfiguredQueues = await getQueuesHealth();
    expect(unconfiguredQueues.ok).toBe(false);
    expect(unconfiguredQueues.redisOk).toBe(false);
    expect(unconfiguredQueues.queues).toHaveLength(ALL_QUEUE_NAMES.length);

    process.env.REDIS_URL = "redis://127.0.0.1:6399";
    const unreachablePing = await pingRedis(undefined, 300);
    expect(unreachablePing.ok).toBe(false);
    expect(unreachablePing.error).toBeDefined();
  });

  it("serves /health and /ready probes and transitions to 503 when draining", async () => {
    delete process.env.REDIS_URL;
    healthController = await startWorkerHealthServer({ port: 0, host: "127.0.0.1" });
    const baseUrl = `http://127.0.0.1:${healthController.port}`;

    const healthRes = await fetch(`${baseUrl}/health`);
    expect(healthRes.status).toBe(200);
    const healthJson = (await healthRes.json()) as { ok: boolean; status: string };
    expect(healthJson.ok).toBe(true);
    expect(healthJson.status).toBe("ok");

    healthController.setReady(true);
    const readyRes = await fetch(`${baseUrl}/ready`);
    expect(readyRes.status).toBe(503);

    healthController.setDraining(true);
    const drainingRes = await fetch(`${baseUrl}/health`);
    expect(drainingRes.status).toBe(503);
  });
});
