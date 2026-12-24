import { ok, withApiHandler } from "@/shared/api/api-response";
import { prisma } from "@/infrastructure/database/prisma";
import { requireAuth } from "@/modules/auth";
import { syncCallExecution } from "@/modules/calls/direct-call.service";

/**
 * Re-syncs completed Bolna calls belonging to the authenticated user that do not
 * yet have a persisted CallUsageRecord (e.g. calls completed before billing was enabled
 * or while Bolna was transitioning from `call-disconnected` -> `completed`).
 */
export const POST = withApiHandler(async (request) => {
  const actor = await requireAuth(request);

  const [completedJobs, existingUsages] = await Promise.all([
    prisma.callJob.findMany({
      where: {
        userId: actor.userId,
        status: "COMPLETED",
      },
      select: { id: true },
      take: 50,
      orderBy: { updatedAt: "desc" },
    }),
    prisma.callUsageRecord.findMany({
      where: { userId: actor.userId },
      select: { callJobId: true },
    }),
  ]);

  const billedJobIds = new Set(existingUsages.map((u) => u.callJobId));
  const pendingSync = completedJobs.filter((j) => !billedJobIds.has(j.id));

  let synced = 0;
  let errors = 0;

  for (const job of pendingSync) {
    try {
      await syncCallExecution(actor, job.id);
      synced += 1;
    } catch {
      errors += 1;
    }
  }

  return ok({ checked: pendingSync.length, synced, errors }, 200);
});
