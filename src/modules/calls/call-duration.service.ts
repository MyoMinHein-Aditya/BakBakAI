import { prisma } from "@/infrastructure/database/prisma";
import { getQueue } from "@/infrastructure/queue/queues";
import { logger } from "@/shared/logging/logger";
import { createBolnaVoiceProvider } from "@/modules/voice-providers/bolna.adapter";
import { resolveVoiceProviderConfig } from "@/modules/voice-providers/provider-config";
import type { CallStatus } from "@/shared/types/common";

export const MAX_CALL_DURATION_SECONDS = 60;
export const MAX_CALL_DURATION_MS = MAX_CALL_DURATION_SECONDS * 1_000;
export const MAX_DURATION_TERMINATION_REASON = "MAX_DURATION_REACHED";
export const CALL_DURATION_ENFORCE_JOB_NAME = "call-duration-enforce";

const TERMINAL_CALL_STATUSES = new Set<CallStatus>([
  "COMPLETED",
  "FAILED",
  "BUSY",
  "NO_ANSWER",
  "CANCELLED",
]);

export interface CallDurationEnforceJobData {
  type: "call-duration-enforce";
  callAttemptId: string;
}

/**
 * Persists `answeredAt` and `deadlineAt` (+60s) on the first ANSWERED signal only,
 * so duplicate webhooks or worker restarts never reset the original 60s deadline.
 * Schedules a BullMQ delayed job on `call-execution` to enforce termination at 60s.
 */
export async function recordCallAnsweredAndScheduleDeadline(params: {
  callAttemptId: string;
  answeredAt?: Date;
  scheduleDelay?: (callAttemptId: string, delayMs: number) => Promise<void>;
}): Promise<{ deadlineAt: Date | null; scheduled: boolean }> {
  const now = params.answeredAt ?? new Date();
  const initialDeadline = new Date(now.getTime() + MAX_CALL_DURATION_MS);

  // Atomic conditional update: only set answeredAt/deadlineAt if not already set.
  await prisma.callAttempt.updateMany({
    where: {
      id: params.callAttemptId,
      answeredAt: null,
    },
    data: {
      answeredAt: now,
      deadlineAt: initialDeadline,
    },
  });

  const attempt = await prisma.callAttempt.findUnique({
    where: { id: params.callAttemptId },
    select: { status: true, deadlineAt: true },
  });

  if (!attempt || !attempt.deadlineAt || TERMINAL_CALL_STATUSES.has(attempt.status)) {
    return { deadlineAt: attempt?.deadlineAt ?? null, scheduled: false };
  }

  const delayMs = Math.max(0, attempt.deadlineAt.getTime() - Date.now());
  try {
    if (params.scheduleDelay) {
      await params.scheduleDelay(params.callAttemptId, delayMs);
    } else {
      const queue = getQueue("call-execution");
      await queue.add(
        CALL_DURATION_ENFORCE_JOB_NAME,
        {
          type: "call-duration-enforce",
          callAttemptId: params.callAttemptId,
        } satisfies CallDurationEnforceJobData,
        {
          jobId: `call-duration-enforce-${params.callAttemptId}`,
          delay: delayMs,
          removeOnComplete: true,
        }
      );
    }
    return { deadlineAt: attempt.deadlineAt, scheduled: true };
  } catch (err) {
    logger.warn("Failed to schedule 60s call-duration enforcement job; recovery/poll will enforce", {
      callAttemptId: params.callAttemptId,
      error: err instanceof Error ? err.message : String(err),
    });
    return { deadlineAt: attempt.deadlineAt, scheduled: false };
  }
}

/**
 * Forcefully terminates an active call at or after its persisted 60-second deadline.
 * Idempotent: ensures the call is finalized only once.
 */
export async function enforceCallDurationLimit(
  callAttemptId: string,
  deps?: {
    now?: Date;
    endProviderCall?: (providerCallId: string) => Promise<void>;
    onSequentialTerminal?: (params: {
      callJobId: string;
      status: CallStatus;
      errorMessage: string | null;
    }) => Promise<void>;
  }
): Promise<{
  enforced: boolean;
  reason: "already_terminal" | "not_found" | "before_deadline" | "max_duration_reached";
}> {
  const now = deps?.now ?? new Date();
  const attempt = await prisma.callAttempt.findUnique({
    where: { id: callAttemptId },
    select: {
      id: true,
      callJobId: true,
      provider: true,
      providerCallSid: true,
      status: true,
      answeredAt: true,
      deadlineAt: true,
      durationSeconds: true,
      endedAt: true,
    },
  });

  if (!attempt) {
    return { enforced: false, reason: "not_found" };
  }
  if (TERMINAL_CALL_STATUSES.has(attempt.status)) {
    return { enforced: false, reason: "already_terminal" };
  }
  if (!attempt.deadlineAt || now.getTime() < attempt.deadlineAt.getTime()) {
    return { enforced: false, reason: "before_deadline" };
  }

  // Attempt provider-side hangup via Bolna `POST /call/{execution_id}/stop`
  if (attempt.providerCallSid) {
    try {
      if (deps?.endProviderCall) {
        await deps.endProviderCall(attempt.providerCallSid);
      } else if (attempt.provider === "bolna") {
        const cfg = resolveVoiceProviderConfig();
        if (cfg.provider === "bolna") {
          const bolna = createBolnaVoiceProvider(cfg);
          await bolna.endCall?.(attempt.providerCallSid);
        }
      }
    } catch (err) {
      logger.warn("Provider hangup call failed during 60s enforcement; finalizing call state", {
        callAttemptId: attempt.id,
        providerCallSid: attempt.providerCallSid,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const elapsedSeconds = attempt.answeredAt
    ? Math.min(
        MAX_CALL_DURATION_SECONDS,
        Math.max(1, Math.round((now.getTime() - attempt.answeredAt.getTime()) / 1_000))
      )
    : MAX_CALL_DURATION_SECONDS;

  const finalStatus: CallStatus = attempt.status === "ANSWERED" ? "COMPLETED" : "CANCELLED";

  // Atomic finalize-once guard: only transition if still non-terminal.
  const updated = await prisma.callAttempt.updateMany({
    where: {
      id: attempt.id,
      status: { notIn: Array.from(TERMINAL_CALL_STATUSES) },
    },
    data: {
      status: finalStatus,
      endedAt: attempt.endedAt ?? now,
      durationSeconds: attempt.durationSeconds ?? elapsedSeconds,
      terminationReason: MAX_DURATION_TERMINATION_REASON,
    },
  });

  if (updated.count === 0) {
    return { enforced: false, reason: "already_terminal" };
  }

  await prisma.callJob.updateMany({
    where: {
      id: attempt.callJobId,
      status: { notIn: Array.from(TERMINAL_CALL_STATUSES) },
    },
    data: {
      status: finalStatus,
      completedAt: now,
      lastErrorCode: MAX_DURATION_TERMINATION_REASON,
      lastErrorMessage: "Call terminated at 60-second platform limit",
    },
  });

  logger.info("Enforced 60-second call duration limit", {
    callAttemptId: attempt.id,
    callJobId: attempt.callJobId,
    finalStatus,
    terminationReason: MAX_DURATION_TERMINATION_REASON,
    elapsedSeconds,
  });

  try {
    if (deps?.onSequentialTerminal) {
      await deps.onSequentialTerminal({
        callJobId: attempt.callJobId,
        status: finalStatus,
        errorMessage: MAX_DURATION_TERMINATION_REASON,
      });
    } else {
      const { notifySequentialCallTerminal } = await import(
        "@/modules/calls/sequential-call.service"
      );
      await notifySequentialCallTerminal({
        callJobId: attempt.callJobId,
        status: finalStatus,
        errorMessage: MAX_DURATION_TERMINATION_REASON,
      });
    }
  } catch (err) {
    logger.warn("Sequential notification failed after 60s enforcement", {
      callJobId: attempt.callJobId,
      error: err instanceof Error ? err.message : String(err),
    });
  }

  return { enforced: true, reason: "max_duration_reached" };
}

/**
 * Recovers active ANSWERED calls with persisted deadlines after a worker restart
 * without resetting their original 60-second deadline.
 */
export async function recoverActiveCallDeadlines(): Promise<{
  enforcedImmediately: number;
  rescheduled: number;
}> {
  const now = new Date();
  const activeAttempts = await prisma.callAttempt.findMany({
    where: {
      status: "ANSWERED",
      deadlineAt: { not: null },
    },
    select: {
      id: true,
      deadlineAt: true,
    },
  });

  let enforcedImmediately = 0;
  let rescheduled = 0;

  for (const attempt of activeAttempts) {
    if (!attempt.deadlineAt) continue;
    if (attempt.deadlineAt.getTime() <= now.getTime()) {
      const res = await enforceCallDurationLimit(attempt.id, { now });
      if (res.enforced) enforcedImmediately += 1;
    } else {
      const res = await recordCallAnsweredAndScheduleDeadline({
        callAttemptId: attempt.id,
      });
      if (res.scheduled) rescheduled += 1;
    }
  }

  if (enforcedImmediately > 0 || rescheduled > 0) {
    logger.info("Recovered active call 60s deadlines on worker startup", {
      enforcedImmediately,
      rescheduled,
    });
  }

  return { enforcedImmediately, rescheduled };
}
