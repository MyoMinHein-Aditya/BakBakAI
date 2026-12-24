import { z } from "zod";
import { ok, withApiHandler } from "@/shared/api/api-response";
import { cacheKeys, invalidateCacheKeys } from "@/infrastructure/cache/cache";
import { ForbiddenError, NotFoundError, ValidationError } from "@/shared/errors/errors";
import { logger } from "@/shared/logging/logger";
import { prisma } from "@/infrastructure/database/prisma";
import { enforceRateLimit } from "@/infrastructure/cache/rate-limit";
import { parseJsonBody } from "@/shared/validation/validation";
import { requireAuth } from "@/modules/auth";

const resetSchema = z
  .object({
    scope: z.enum(["event", "all_user_data"]),
    eventId: z.string().trim().min(1).optional(),
    confirmation: z.string().trim(),
    secondConfirmation: z.boolean().optional(),
  })
  .strict();

/**
 * Controlled, authorized, transactional data reset.
 * - `event`: Deletes a single event's business data owned by the caller.
 * - `all_user_data`: Deletes ALL business data owned by the caller (requires secondConfirmation=true).
 * - Full database reset is intentionally NOT exposed via the application API/UI.
 */
export const POST = withApiHandler(async (request) => {
  const actor = await requireAuth(request);
  const userId = actor.userId;

  await enforceRateLimit({
    bucket: "data-reset",
    identifier: userId,
    limit: 5,
    windowSeconds: 60,
  });

  const input = await parseJsonBody(request, resetSchema);

  if (input.confirmation !== "RESET") {
    throw new ValidationError('Confirmation text must be exactly "RESET".');
  }

  if (input.scope === "event") {
    if (!input.eventId) {
      throw new ValidationError("eventId is required for event reset scope.");
    }

    const event = await prisma.event.findFirst({
      where: { id: input.eventId, deletedAt: null },
      select: { id: true, userId: true, title: true },
    });
    if (!event) {
      throw new NotFoundError("Event not found");
    }
    if (event.userId !== userId && actor.role !== "admin") {
      throw new ForbiddenError("You do not have permission to reset this event");
    }

    const deleted = await prisma.$transaction(async (tx) => {
      const attemptIds = (
        await tx.callAttempt.findMany({
          where: { callJob: { eventId: event.id } },
          select: { id: true },
        })
      ).map((a) => a.id);

      const transcripts = await tx.transcript.deleteMany({
        where: { callAttemptId: { in: attemptIds } },
      });
      const rsvps = await tx.rsvp.deleteMany({ where: { eventId: event.id } });
      await tx.webhookEvent.updateMany({
        where: { callAttemptId: { in: attemptIds } },
        data: { callAttemptId: null },
      });
      await tx.optOut.updateMany({
        where: { callAttemptId: { in: attemptIds } },
        data: { callAttemptId: null },
      });
      const attempts = await tx.callAttempt.deleteMany({
        where: { id: { in: attemptIds } },
      });
      const callJobs = await tx.callJob.deleteMany({ where: { eventId: event.id } });
      const campaigns = await tx.campaign.deleteMany({ where: { eventId: event.id } });
      const guests = await tx.guest.deleteMany({ where: { eventId: event.id } });

      await tx.auditLog.create({
        data: {
          userId: event.userId,
          action: "DATA_RESET_EVENT",
          entityType: "Event",
          entityId: event.id,
          metadata: {
            eventTitle: event.title,
            deletedGuests: guests.count,
            deletedCampaigns: campaigns.count,
            deletedCallJobs: callJobs.count,
            deletedAttempts: attempts.count,
            deletedTranscripts: transcripts.count,
            deletedRsvps: rsvps.count,
          },
        },
      });

      return {
        guests: guests.count,
        campaigns: campaigns.count,
        callJobs: callJobs.count,
        attempts: attempts.count,
        transcripts: transcripts.count,
        rsvps: rsvps.count,
      };
    });

    await invalidateCacheKeys([
      cacheKeys.userDashboard(event.userId),
      cacheKeys.userEvents(event.userId),
      cacheKeys.eventSummary(event.id),
    ]);

    logger.warn("User reset event data", { userId, eventId: event.id, deleted });
    return ok({ scope: "event", eventId: event.id, deleted }, 200);
  }

  // scope === "all_user_data"
  if (input.secondConfirmation !== true) {
    throw new ValidationError(
      "Additional confirmation is required to delete all your application data."
    );
  }

  const deleted = await prisma.$transaction(async (tx) => {
    const attemptIds = (
      await tx.callAttempt.findMany({
        where: { userId },
        select: { id: true },
      })
    ).map((a) => a.id);

    const transcripts = await tx.transcript.deleteMany({ where: { userId } });
    const rsvps = await tx.rsvp.deleteMany({ where: { userId } });
    await tx.webhookEvent.updateMany({
      where: { callAttemptId: { in: attemptIds } },
      data: { callAttemptId: null },
    });
    await tx.optOut.updateMany({
      where: { callAttemptId: { in: attemptIds } },
      data: { callAttemptId: null },
    });
    const attempts = await tx.callAttempt.deleteMany({ where: { userId } });
    const callJobs = await tx.callJob.deleteMany({ where: { userId } });
    const campaigns = await tx.campaign.deleteMany({ where: { userId } });
    const guests = await tx.guest.deleteMany({ where: { userId } });
    const exportJobs = await tx.exportJob.deleteMany({ where: { userId } });
    const eventAgents = await tx.eventAgent.deleteMany({ where: { userId } });
    const optOuts = await tx.optOut.deleteMany({ where: { userId } });
    const events = await tx.event.deleteMany({ where: { userId } });
    const voiceConsents = await tx.voiceConsent.deleteMany({ where: { userId } });
    const voiceProfiles = await tx.voiceProfile.deleteMany({
      where: { userId, isPreset: false },
    });

    await tx.auditLog.create({
      data: {
        userId,
        action: "DATA_RESET_ALL_USER_DATA",
        entityType: "User",
        entityId: userId,
        metadata: {
          deletedEvents: events.count,
          deletedEventAgents: eventAgents.count,
          deletedGuests: guests.count,
          deletedCampaigns: campaigns.count,
          deletedCallJobs: callJobs.count,
          deletedAttempts: attempts.count,
          deletedTranscripts: transcripts.count,
          deletedRsvps: rsvps.count,
          deletedExportJobs: exportJobs.count,
          deletedOptOuts: optOuts.count,
          deletedVoiceConsents: voiceConsents.count,
          deletedVoiceProfiles: voiceProfiles.count,
        },
      },
    });

    return {
      events: events.count,
      eventAgents: eventAgents.count,
      guests: guests.count,
      campaigns: campaigns.count,
      callJobs: callJobs.count,
      attempts: attempts.count,
      transcripts: transcripts.count,
      rsvps: rsvps.count,
      exportJobs: exportJobs.count,
      optOuts: optOuts.count,
      voiceConsents: voiceConsents.count,
      voiceProfiles: voiceProfiles.count,
    };
  });

  await invalidateCacheKeys([
    cacheKeys.userDashboard(userId),
    cacheKeys.userEvents(userId),
  ]);

  logger.warn("User reset all application data", { userId, deleted });
  return ok({ scope: "all_user_data", deleted }, 200);
});
