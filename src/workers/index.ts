import { pathToFileURL } from "node:url";
import { Worker, type ConnectionOptions, type Job } from "bullmq";
import { logger } from "@/shared/logging/logger";
import { closeRedisConnections, createRedisConnection } from "@/infrastructure/cache/redis";
import {
  CALL_DURATION_ENFORCE_JOB_NAME,
  enforceCallDurationLimit,
  recoverActiveCallDeadlines,
  type CallDurationEnforceJobData,
} from "@/modules/calls/call-duration.service";
import {
  handleSequentialCallTerminal,
  processSequentialDispatchJob,
  processSequentialPollJob,
  recoverActiveSequentialBatches,
  SEQUENTIAL_JOB_NAMES,
  type SequentialAdvanceJobData,
  type SequentialDispatchJobData,
  type SequentialPollJobData,
} from "@/modules/calls/sequential-call.service";
import { startWorkerHealthServer, type WorkerHealthController } from "@/workers/health";
import {
  closeQueues,
  getQueuePrefix,
  PHASE1_QUEUE_NAMES,
  type Phase1QueueName,
} from "@/infrastructure/queue/queues";

export const WORKER_CONCURRENCY: Record<Phase1QueueName, number> = {
  "campaign-dispatch": 1,
  "call-execution": 5,
  "webhook-processing": 10,
  "transcript-processing": 3,
  "rsvp-processing": 5,
  "export-processing": 2,
};

const SHUTDOWN_TIMEOUT_MS = 25_000;

export interface WorkerRuntime {
  workers: Worker[];
  health: WorkerHealthController;
  shutdown: (signal?: string) => Promise<void>;
}

async function processQueueJob(
  queueName: Phase1QueueName,
  job: Job
): Promise<unknown> {
  if (queueName === "campaign-dispatch") {
    if (job.name === SEQUENTIAL_JOB_NAMES.DISPATCH) {
      const data = job.data as SequentialDispatchJobData;
      return processSequentialDispatchJob(data.campaignId);
    }
    if (job.name === SEQUENTIAL_JOB_NAMES.POLL) {
      const data = job.data as SequentialPollJobData;
      return processSequentialPollJob(data);
    }
    if (job.name === SEQUENTIAL_JOB_NAMES.ADVANCE) {
      const data = job.data as SequentialAdvanceJobData;
      return handleSequentialCallTerminal({
        campaignId: data.campaignId,
        callJobId: data.callJobId,
        status: data.status,
        errorMessage: data.errorMessage ?? null,
        source: data.source,
      });
    }
  }

  if (queueName === "call-execution" && job.name === CALL_DURATION_ENFORCE_JOB_NAME) {
    const data = job.data as CallDurationEnforceJobData;
    return enforceCallDurationLimit(data.callAttemptId);
  }

  logger.info("Worker received job", {
    queue: queueName,
    jobId: job.id,
    jobName: job.name,
    attemptsMade: job.attemptsMade,
  });

  return {
    status: "acknowledged",
    queue: queueName,
    jobId: job.id,
  };
}

/**
 * Starts the BullMQ worker pool for all 6 Phase 1 queues and the HTTP health server.
 * Attaches SIGTERM/SIGINT handlers for graceful shutdown (drain -> worker.close -> Redis quit).
 */
export async function startWorkerRuntime(options?: {
  healthPort?: number;
  registerSignals?: boolean;
}): Promise<WorkerRuntime> {
  const prefix = getQueuePrefix();
  const health = await startWorkerHealthServer({ port: options?.healthPort });

  const workers: Worker[] = PHASE1_QUEUE_NAMES.map((queueName) => {
    const connection = createRedisConnection({
      lazyConnect: true,
      connectionName: `bakbak-worker-${queueName}`,
    });

    const worker = new Worker(queueName, async (job) => processQueueJob(queueName, job), {
      connection: connection as unknown as ConnectionOptions,
      prefix,
      concurrency: WORKER_CONCURRENCY[queueName],
    });

    worker.on("error", (err: Error) => {
      logger.error("BullMQ worker error", {
        queue: queueName,
        error: err.message,
      });
    });

    worker.on("failed", (job: Job | undefined, err: Error) => {
      logger.warn("BullMQ job failed", {
        queue: queueName,
        jobId: job?.id,
        attemptsMade: job?.attemptsMade,
        error: err.message,
      });
    });

    return worker;
  });

  health.setReady(true);
  logger.info("BakBak worker runtime started", {
    prefix,
    queues: PHASE1_QUEUE_NAMES,
    healthPort: health.port,
  });

  // Crash/restart recovery: resume any active sequential batches persisted in PostgreSQL.
  void recoverActiveSequentialBatches().catch((err: unknown) => {
    logger.warn("Sequential batch recovery check failed on startup", {
      error: err instanceof Error ? err.message : String(err),
    });
  });

  // Crash/restart recovery: enforce or reschedule persisted 60s call deadlines.
  void recoverActiveCallDeadlines().catch((err: unknown) => {
    logger.warn("Active call 60s deadline recovery failed on startup", {
      error: err instanceof Error ? err.message : String(err),
    });
  });

  let shutdownPromise: Promise<void> | null = null;

  const shutdown = async (signal = "MANUAL"): Promise<void> => {
    if (shutdownPromise) {
      return shutdownPromise;
    }

    shutdownPromise = (async () => {
      logger.info("Worker runtime shutting down", { signal });
      health.setDraining(true);

      await Promise.race([
        Promise.allSettled(workers.map((worker) => worker.close())),
        new Promise<void>((resolve) => setTimeout(resolve, SHUTDOWN_TIMEOUT_MS)),
      ]);

      await closeQueues();
      await closeRedisConnections();
      await health.close();

      logger.info("Worker runtime shutdown complete", { signal });
    })();

    return shutdownPromise;
  };

  if (options?.registerSignals ?? true) {
    const handleSignal = (sig: NodeJS.Signals) => {
      void shutdown(sig).finally(() => {
        process.exitCode = 0;
      });
    };

    process.once("SIGTERM", handleSignal);
    process.once("SIGINT", handleSignal);
  }

  return { workers, health, shutdown };
}

function isMainEntrypoint(): boolean {
  const entry = process.argv[1];
  if (!entry) {
    return false;
  }
  try {
    return import.meta.url === pathToFileURL(entry).href;
  } catch {
    return false;
  }
}

if (isMainEntrypoint()) {
  startWorkerRuntime().catch((err: unknown) => {
    logger.error("Fatal error starting worker runtime", {
      error: err instanceof Error ? err.message : String(err),
    });
    process.exitCode = 1;
  });
}
