import { logger } from "@/lib/logger";
import { pingRedis } from "@/lib/redis";
import type { CallEventContext, TelephonyAdapter } from "@/modules/telephony";
import { buildIdempotencyKey, buildJobId, getQueue } from "@/workers/queues";

export const DEMO_MAX_CONCURRENT_CALLS = 2;
export const DEMO_MAX_RETRIES = 1; // 1 initial attempt + 1 retry = max 2 attempts

export interface DemoCallJobTarget {
  callJobId: string;
  userId: string;
  eventId: string;
  campaignId: string;
  guestId: string;
  guestName: string | null;
  phoneE164: string;
  preferredLanguage: string | null;
  scriptTemplate: string | null;
  attemptCount: number;
  /** Event details for a live provider's prompt. Not needed by the demo. */
  context?: CallEventContext;
  /** Agent a live provider should use for this call. */
  agentId?: string;
}

export interface DemoCallPersistence {
  createAttempt(data: {
    userId: string;
    callJobId: string;
    attemptNo: number;
    idempotencyKey: string;
    provider: string;
    startedAt: Date;
  }): Promise<{ id: string }>;
  completeAttempt(
    attemptId: string,
    data: {
      provider: string;
      providerCallSid: string;
      status: "INITIATED" | "COMPLETED" | "FAILED" | "BUSY" | "NO_ANSWER";
      durationSeconds: number | null;
      endedAt: Date | null;
      errorCode?: string;
      errorMessage?: string;
    }
  ): Promise<void>;
  createTranscript(data: {
    userId: string;
    callAttemptId: string;
    provider: string;
    rawText: string;
    detectedLanguage?: string;
  }): Promise<void>;
  ensurePendingRsvp(data: {
    userId: string;
    eventId: string;
    guestId: string;
    callAttemptId: string;
  }): Promise<void>;
  updateCallJob(
    callJobId: string,
    data: {
      status: "QUEUED" | "INITIATED" | "COMPLETED" | "FAILED" | "BUSY" | "NO_ANSWER";
      attemptCount: number;
      lastErrorCode?: string | null;
      lastErrorMessage?: string | null;
      completedAt?: Date | null;
    }
  ): Promise<void>;
}

/**
 * Best-effort enqueue to BullMQ `call-execution` queue when Redis is reachable.
 * Falls back cleanly to `"db-fallback"` if Redis is unavailable.
 */
export async function tryEnqueueDemoCallJobs(
  jobs: DemoCallJobTarget[]
): Promise<"bullmq" | "db-fallback"> {
  try {
    const health = await pingRedis(undefined, 500);
    if (!health.ok) {
      return "db-fallback";
    }

    const queue = getQueue("call-execution");
    let enqueueTimer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        Promise.all(
          jobs.map((job) =>
            queue.add(
              "demo-call-execution",
              {
                mode: "DEMO_SIMULATION",
                callJobId: job.callJobId,
                campaignId: job.campaignId,
                guestId: job.guestId,
              },
              {
                jobId: buildJobId("demo", job.campaignId, job.callJobId),
              }
            )
          )
        ),
        new Promise<never>((_, reject) => {
          enqueueTimer = setTimeout(() => {
            reject(new Error("BullMQ enqueue timed out after 1500ms"));
          }, 1500);
        }),
      ]);
    } finally {
      if (enqueueTimer !== undefined) {
        clearTimeout(enqueueTimer);
      }
    }
    return "bullmq";
  } catch (error) {
    logger.warn("BullMQ enqueue unavailable; using DB-backed bounded fallback", {
      errorMessage: error instanceof Error ? error.message : String(error),
    });
    return "db-fallback";
  }
}

async function runSingleDemoJob(
  job: DemoCallJobTarget,
  adapter: TelephonyAdapter,
  persistence: DemoCallPersistence
): Promise<void> {
  const isLive = adapter.mode === "LIVE_PROVIDER";
  // A live call is tried once here. The provider reports the outcome on its webhook.
  const maxAttempts = isLive ? 1 : DEMO_MAX_RETRIES + 1; // demo: 2 total attempts
  let attemptNo = job.attemptCount;

  while (attemptNo < maxAttempts) {
    attemptNo += 1;
    const startedAt = new Date();
    const idempotencyKey = buildIdempotencyKey("attempt", job.callJobId, attemptNo);

    await persistence.updateCallJob(job.callJobId, {
      status: "INITIATED",
      attemptCount: attemptNo,
    });

    const attempt = await persistence.createAttempt({
      userId: job.userId,
      callJobId: job.callJobId,
      attemptNo,
      idempotencyKey,
      provider: adapter.provider,
      startedAt,
    });

    const result = await adapter.initiateCall({
      callJobId: job.callJobId,
      attemptNo,
      idempotencyKey,
      toPhoneE164: job.phoneE164,
      guestName: job.guestName,
      scriptTemplate: job.scriptTemplate,
      languageCode: job.preferredLanguage,
      mode: adapter.mode,
      context: job.context,
      agentId: job.agentId,
    });

    await persistence.completeAttempt(attempt.id, {
      provider: result.provider,
      providerCallSid: result.providerCallSid,
      status: result.status,
      durationSeconds: result.durationSeconds,
      endedAt: result.status === "INITIATED" ? null : new Date(),
      errorCode: result.errorCode,
      errorMessage: result.errorMessage,
    });

    // Never auto-confirm RSVP on COMPLETED call; keep PENDING or UNCLEAR
    await persistence.ensurePendingRsvp({
      userId: job.userId,
      eventId: job.eventId,
      guestId: job.guestId,
      callAttemptId: attempt.id,
    });

    if (result.status === "INITIATED") {
      // Accepted by the live provider. Its webhook finishes the attempt and the job.
      await persistence.updateCallJob(job.callJobId, {
        status: "INITIATED",
        attemptCount: attemptNo,
        lastErrorCode: null,
        lastErrorMessage: null,
      });
      return;
    }

    if (result.status === "COMPLETED") {
      if (result.simulatedTranscript) {
        await persistence.createTranscript({
          userId: job.userId,
          callAttemptId: attempt.id,
          provider: result.provider,
          rawText: result.simulatedTranscript,
          detectedLanguage: result.detectedLanguage,
        });
      }

      await persistence.updateCallJob(job.callJobId, {
        status: "COMPLETED",
        attemptCount: attemptNo,
        lastErrorCode: null,
        lastErrorMessage: null,
        completedAt: new Date(),
      });
      return;
    }

    const hasRetryLeft = attemptNo < maxAttempts;
    if (!hasRetryLeft) {
      await persistence.updateCallJob(job.callJobId, {
        status: result.status,
        attemptCount: attemptNo,
        lastErrorCode: result.errorCode ?? null,
        lastErrorMessage: result.errorMessage ?? null,
        completedAt: new Date(),
      });
      return;
    }

    // Retry once on simulated failure
    await persistence.updateCallJob(job.callJobId, {
      status: "QUEUED",
      attemptCount: attemptNo,
      lastErrorCode: result.errorCode ?? null,
      lastErrorMessage: result.errorMessage ?? null,
    });
  }
}

/**
 * Executes demo call jobs with bounded concurrency (max 2 concurrent)
 * and bounded retries (max 1 retry per job).
 */
export async function runBoundedDemoSimulation(
  jobs: DemoCallJobTarget[],
  adapter: TelephonyAdapter,
  persistence: DemoCallPersistence,
  concurrency = DEMO_MAX_CONCURRENT_CALLS
): Promise<number> {
  if (jobs.length === 0) {
    return 0;
  }

  const workerCount = Math.min(Math.max(concurrency, 1), DEMO_MAX_CONCURRENT_CALLS, jobs.length);
  let cursor = 0;

  async function worker(): Promise<void> {
    while (cursor < jobs.length) {
      const idx = cursor;
      cursor += 1;
      const target = jobs[idx];
      if (target) {
        await runSingleDemoJob(target, adapter, persistence);
      }
    }
  }

  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return jobs.length;
}
