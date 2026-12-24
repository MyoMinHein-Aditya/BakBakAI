import { Queue, Worker, type ConnectionOptions, type Job } from "bullmq";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { closeRedisConnections, createRedisConnection, pingRedis } from "@/infrastructure/cache/redis";
import { buildJobId, getQueuePrefix } from "@/infrastructure/queue/queues";

const LIVE_REDIS_URL = process.env.REDIS_URL ?? "redis://localhost:6379";

describe("Phase 1 Live Redis & BullMQ Integration", () => {
  const originalRedisUrl = process.env.REDIS_URL;
  const runId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const testPrefix = `${getQueuePrefix("test")}:live:${runId}`;

  const activeWorkers: Worker[] = [];
  const activeQueues: Queue[] = [];

  function makeQueueName(label: string): string {
    return `live-${label}-${runId}`;
  }

  beforeAll(() => {
    process.env.REDIS_URL = LIVE_REDIS_URL;
  });

  afterEach(async () => {
    while (activeWorkers.length > 0) {
      const worker = activeWorkers.pop();
      if (worker) {
        await worker.close();
      }
    }

    while (activeQueues.length > 0) {
      const queue = activeQueues.pop();
      if (queue) {
        try {
          await queue.obliterate({ force: true });
        } catch {
          // Ignore cleanup errors if queue was already closed in the test
        }
        await queue.close();
      }
    }

    await closeRedisConnections();
  });

  afterAll(() => {
    if (originalRedisUrl === undefined) {
      delete process.env.REDIS_URL;
    } else {
      process.env.REDIS_URL = originalRedisUrl;
    }
  });

  it("pingRedis() succeeds against live Redis", async () => {
    const health = await pingRedis(undefined, 2000);

    expect(health.ok).toBe(true);
    expect(health.latencyMs).toBeTypeOf("number");
    expect(health.latencyMs).toBeGreaterThanOrEqual(0);
    expect(health.error).toBeUndefined();
  });

  it("enqueues and processes a test job via BullMQ Queue and Worker", async () => {
    const queueName = makeQueueName("process");
    const queueConn = createRedisConnection({ connectionName: "live-test-queue-process" });
    const workerConn = createRedisConnection({ connectionName: "live-test-worker-process" });

    const queue = new Queue(queueName, {
      connection: queueConn as unknown as ConnectionOptions,
      prefix: testPrefix,
    });
    activeQueues.push(queue);

    const processedPayloads: Array<{ message: string; jobId: string | undefined }> = [];

    const completedPromise = new Promise<{ ok: boolean; echo: string }>((resolve, reject) => {
      const worker = new Worker(
        queueName,
        async (job: Job<{ message: string }>) => {
          processedPayloads.push({ message: job.data.message, jobId: job.id });
          return { ok: true, echo: job.data.message };
        },
        {
          connection: workerConn as unknown as ConnectionOptions,
          prefix: testPrefix,
        }
      );
      activeWorkers.push(worker);

      worker.on("completed", (_job, result: { ok: boolean; echo: string }) => {
        resolve(result);
      });
      worker.on("failed", (_job, err) => {
        reject(err);
      });
      worker.on("error", reject);
    });

    const jobId = buildJobId("live", "echo", runId);
    const job = await queue.add("echo-job", { message: "hello-bakbak" }, { jobId });

    const result = await completedPromise;

    expect(job.id).toBe(jobId);
    expect(result).toEqual({ ok: true, echo: "hello-bakbak" });
    expect(processedPayloads).toEqual([{ message: "hello-bakbak", jobId }]);
  });

  it("deduplicates jobs with the same custom jobId", async () => {
    const queueName = makeQueueName("dedup");
    const queueConn = createRedisConnection({ connectionName: "live-test-queue-dedup" });
    const workerConn = createRedisConnection({ connectionName: "live-test-worker-dedup" });

    const queue = new Queue(queueName, {
      connection: queueConn as unknown as ConnectionOptions,
      prefix: testPrefix,
    });
    activeQueues.push(queue);

    const dedupJobId = buildJobId("dedup", "call", "123", runId);

    const firstJob = await queue.add("dedup-job", { seq: 1 }, { jobId: dedupJobId });
    const secondJob = await queue.add("dedup-job", { seq: 2 }, { jobId: dedupJobId });

    expect(firstJob.id).toBe(dedupJobId);
    expect(secondJob.id).toBe(dedupJobId);

    const counts = await queue.getJobCounts("waiting", "delayed", "active");
    expect(counts.waiting).toBe(1);

    const seenSeqs: number[] = [];
    const completedPromise = new Promise<void>((resolve, reject) => {
      const worker = new Worker(
        queueName,
        async (job: Job<{ seq: number }>) => {
          seenSeqs.push(job.data.seq);
          return { processedSeq: job.data.seq };
        },
        {
          connection: workerConn as unknown as ConnectionOptions,
          prefix: testPrefix,
        }
      );
      activeWorkers.push(worker);

      worker.on("completed", () => resolve());
      worker.on("failed", (_job, err) => reject(err));
      worker.on("error", reject);
    });

    await completedPromise;

    // Brief wait to ensure no duplicate second execution occurs
    await new Promise((r) => setTimeout(r, 100));
    expect(seenSeqs).toEqual([1]);
  });

  it("retries transient failures with exponential backoff before succeeding", async () => {
    const queueName = makeQueueName("retry");
    const queueConn = createRedisConnection({ connectionName: "live-test-queue-retry" });
    const workerConn = createRedisConnection({ connectionName: "live-test-worker-retry" });

    const queue = new Queue(queueName, {
      connection: queueConn as unknown as ConnectionOptions,
      prefix: testPrefix,
      defaultJobOptions: {
        attempts: 3,
        backoff: {
          type: "exponential",
          delay: 150,
        },
      },
    });
    activeQueues.push(queue);

    const attemptTimestamps: number[] = [];
    let failedEvents = 0;

    const completedPromise = new Promise<{ recovered: boolean; attempts: number }>(
      (resolve, reject) => {
        const worker = new Worker(
          queueName,
          async (job: Job) => {
            attemptTimestamps.push(Date.now());
            if (job.attemptsMade < 2) {
              throw new Error(`Transient error on attempt ${job.attemptsMade + 1}`);
            }
            return { recovered: true, attempts: job.attemptsMade + 1 };
          },
          {
            connection: workerConn as unknown as ConnectionOptions,
            prefix: testPrefix,
          }
        );
        activeWorkers.push(worker);

        worker.on("failed", () => {
          failedEvents += 1;
        });
        worker.on("completed", (_job, result: { recovered: boolean; attempts: number }) => {
          resolve(result);
        });
        worker.on("error", reject);
      }
    );

    await queue.add(
      "retry-job",
      { transient: true },
      { jobId: buildJobId("retry", runId) }
    );

    const result = await completedPromise;

    expect(result).toEqual({ recovered: true, attempts: 3 });
    expect(failedEvents).toBe(2);
    expect(attemptTimestamps).toHaveLength(3);

    const firstGapMs = attemptTimestamps[1]! - attemptTimestamps[0]!;
    const secondGapMs = attemptTimestamps[2]! - attemptTimestamps[1]!;

    // Exponential backoff with base 150ms: ~150ms then ~300ms (allow minor timer jitter)
    expect(firstGapMs).toBeGreaterThanOrEqual(100);
    expect(secondGapMs).toBeGreaterThanOrEqual(220);
    expect(secondGapMs).toBeGreaterThan(firstGapMs);
  }, 10_000);

  it("performs graceful shutdown via worker.close(), queue.close(), and redis.quit()", async () => {
    const queueName = makeQueueName("shutdown");
    const queueConn = createRedisConnection({ connectionName: "live-test-queue-shutdown" });
    const workerConn = createRedisConnection({ connectionName: "live-test-worker-shutdown" });

    const queue = new Queue(queueName, {
      connection: queueConn as unknown as ConnectionOptions,
      prefix: testPrefix,
    });

    let jobStartedResolve!: () => void;
    const jobStarted = new Promise<void>((resolve) => {
      jobStartedResolve = resolve;
    });

    let jobFinished = false;

    const worker = new Worker(
      queueName,
      async () => {
        jobStartedResolve();
        await new Promise((r) => setTimeout(r, 150));
        jobFinished = true;
        return { drained: true };
      },
      {
        connection: workerConn as unknown as ConnectionOptions,
        prefix: testPrefix,
      }
    );

    await queue.add("shutdown-job", { drain: true }, { jobId: buildJobId("shutdown", runId) });
    await jobStarted;

    // worker.close() must wait for the in-flight job to complete before resolving
    await worker.close();
    expect(jobFinished).toBe(true);

    await queue.obliterate({ force: true });
    await queue.close();

    const workerQuit = await workerConn.quit();
    const queueQuit = await queueConn.quit();

    const waitForEnd = (client: ReturnType<typeof createRedisConnection>) =>
      client.status === "end"
        ? Promise.resolve()
        : new Promise<void>((resolve) => {
            client.once("end", () => resolve());
          });

    await Promise.all([waitForEnd(workerConn), waitForEnd(queueConn)]);

    expect(workerQuit).toBe("OK");
    expect(queueQuit).toBe("OK");
    expect(workerConn.status).toBe("end");
    expect(queueConn.status).toBe("end");
  });
});
