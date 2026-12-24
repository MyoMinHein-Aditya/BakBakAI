import type { Prisma } from "@prisma/client";
import { ok, withApiHandler } from "@/shared/api/api-response";
import { logger } from "@/shared/logging/logger";
import { prisma } from "@/infrastructure/database/prisma";
import { parseJsonBody } from "@/shared/validation/validation";
import { recordCallUsage } from "@/modules/billing/billing.service";
import { recordCallAnsweredAndScheduleDeadline } from "@/modules/calls/call-duration.service";
import { notifySequentialCallTerminal } from "@/modules/calls/sequential-call.service";
import { createVoiceProvider } from "@/modules/voice-providers";
import { createPrismaWebhooksRepository } from "@/modules/webhooks";
import type { CallStatus, RsvpStatus } from "@/shared/types/common";

/**
 * Conservatively extracts an RSVP status from transcript text / structured data.
 * NEVER marks a guest CONFIRMED merely because a call was answered or completed.
 */
function extractConservativeRsvp(
  transcript?: string,
  extractedData?: Record<string, unknown>
): RsvpStatus | null {
  const rawStructured = extractedData?.rsvp ?? extractedData?.attending ?? extractedData?.status;
  if (typeof rawStructured === "string") {
    const s = rawStructured.trim().toLowerCase();
    if (["yes", "attending", "confirmed", "accepted", "coming", "true"].includes(s)) {
      return "CONFIRMED";
    }
    if (["no", "not_attending", "not attending", "declined", "cannot_attend", "false"].includes(s)) {
      return "DECLINED";
    }
    if (["maybe", "unsure", "tentative"].includes(s)) return "MAYBE";
    if (["callback", "call_back", "callback_requested", "call_later"].includes(s)) {
      return "CALLBACK_REQUESTED";
    }
  }

  if (!transcript || transcript.trim().length === 0) {
    return null;
  }

  const text = transcript.toLowerCase();
  const hasCallback =
    /\b(call back|callback|call me later|call later|busy right now|not a good time|not convenient)\b/.test(
      text
    ) || /(बाद में कॉल|दोबारा कॉल|व्यस्त हूँ|अभी समय नहीं|सुविधाजनक नहीं)/.test(text);
  const hasDecline =
    /\b(can't make it|cannot make it|won't be able|not coming|not attending|unable to attend|nahi aa|nahin aa)\b/.test(
      text
    ) || /(नहीं आ|नही आ|आ नहीं पाऊँ|नहीं आ पाऊँ|नहीं आ सकती|नहीं आ सकता)/.test(text);
  const hasConfirm =
    /\b(i will come|i'll be there|yes i can|definitely coming|count me in|attending|haan aaunga|haan aaungi|zaroor aa)\b/.test(
      text
    ) || /(हाँ.*आ|आ रहा हूँ|आ रही हूँ|आ सकते हैं|ज़रूर आ|पक्का आ)/.test(text);
  const hasMaybe =
    /\b(later|let you know|confirm later|maybe|not sure|will tell you)\b/.test(text) ||
    /(बाद में बता|सोचकर बता|चेक करके बता|अभी पता नहीं|शायद)/.test(text);

  if (hasCallback && !hasConfirm && !hasDecline) return "CALLBACK_REQUESTED";
  if (hasDecline && !hasConfirm) return "DECLINED";
  if (hasConfirm && !hasDecline) return "CONFIRMED";
  if (hasMaybe && !hasConfirm && !hasDecline) return "MAYBE";
  return "UNCLEAR";
}

const STATUS_RANK: Record<CallStatus, number> = {
  QUEUED: 1,
  INITIATED: 2,
  RINGING: 3,
  ANSWERED: 4,
  COMPLETED: 5,
  FAILED: 5,
  BUSY: 5,
  NO_ANSWER: 5,
  CANCELLED: 5,
};

const TERMINAL_STATUSES = new Set<CallStatus>([
  "COMPLETED",
  "FAILED",
  "BUSY",
  "NO_ANSWER",
  "CANCELLED",
]);

const webhooksRepository = createPrismaWebhooksRepository();

export const POST = withApiHandler(async (request) => {
  const rawPayload = await parseJsonBody(request);
  const headerMap: Record<string, string | undefined> = {};
  request.headers.forEach((value, key) => {
    headerMap[key] = value;
  });

  const provider = createVoiceProvider({
    ...process.env,
    VOICE_PROVIDER: "bolna",
  });

  const normalized = await provider.normalizeWebhook(rawPayload, headerMap);

  const existing = await webhooksRepository.findWebhookEvent(
    normalized.provider,
    normalized.providerEventId
  );

  if (existing && existing.processedAt !== null) {
    return ok(
      {
        accepted: true,
        duplicate: true,
        ignoredOutOfOrder: false,
        webhookEventId: existing.id,
        callAttemptId: existing.callAttemptId,
      },
      200
    );
  }

  let webhookEvent = existing;
  if (!webhookEvent) {
    try {
      webhookEvent = await webhooksRepository.createWebhookEvent({
        provider: normalized.provider,
        providerEventId: normalized.providerEventId,
        providerCallSid: normalized.providerCallId,
        eventType: normalized.rawStatus,
        payload: (normalized.rawPayload && typeof normalized.rawPayload === "object"
          ? normalized.rawPayload
          : { raw: normalized.rawPayload }) as Record<string, unknown>,
      });
    } catch (err) {
      if (
        typeof err === "object" &&
        err !== null &&
        "code" in err &&
        (err as { code?: unknown }).code === "P2002"
      ) {
        return ok({ duplicate: true, ignoredOutOfOrder: false }, 200);
      }
      throw err;
    }
  }

  const attempt = await webhooksRepository.findCallAttemptBySid(normalized.providerCallId);
  if (!attempt) {
    await webhooksRepository.markWebhookEventProcessed(webhookEvent.id, {
      callAttemptId: null,
      processedAt: new Date(),
      processingError: "CallAttempt not found for Bolna execution_id",
    });

    return ok(
      {
        accepted: true,
        duplicate: false,
        ignoredOutOfOrder: false,
        webhookEventId: webhookEvent.id,
        callAttemptId: null,
      },
      200
    );
  }

  const incomingRank = STATUS_RANK[normalized.status];
  const shouldUpdateAttempt = incomingRank > STATUS_RANK[attempt.status];
  const shouldUpdateJob = incomingRank > STATUS_RANK[attempt.callJob.status];
  const ignoredOutOfOrder = !shouldUpdateAttempt && !shouldUpdateJob;

  if (shouldUpdateAttempt || shouldUpdateJob) {
    await webhooksRepository.updateCallAttemptAndJob({
      callAttemptId: attempt.id,
      callJobId: attempt.callJobId,
      updateAttempt: shouldUpdateAttempt,
      updateJob: shouldUpdateJob,
      status: normalized.status,
      durationSeconds: normalized.durationSeconds ?? null,
      errorCode: normalized.errorCode ?? null,
      errorMessage: normalized.errorMessage ?? null,
      isTerminal: TERMINAL_STATUSES.has(normalized.status),
    });
  }

  if (normalized.status === "ANSWERED") {
    await recordCallAnsweredAndScheduleDeadline({ callAttemptId: attempt.id });
  }

  // Persist transcript & conservative RSVP extraction when available.
  const extractedRsvp = extractConservativeRsvp(normalized.transcript, normalized.extractedData);
  if (normalized.transcript && normalized.transcript.trim().length > 0) {
    const attemptMeta = await prisma.callAttempt.findUnique({
      where: { id: attempt.id },
      select: {
        userId: true,
        callJob: {
          select: {
            eventId: true,
            guestId: true,
          },
        },
      },
    });

    if (attemptMeta) {
      await prisma.transcript.upsert({
        where: { callAttemptId: attempt.id },
        create: {
          userId: attemptMeta.userId,
          callAttemptId: attempt.id,
          provider: normalized.provider,
          rawText: normalized.transcript,
          extractedRsvpStatus: extractedRsvp,
          rawPayload: (normalized.rawPayload && typeof normalized.rawPayload === "object"
            ? normalized.rawPayload
            : { raw: normalized.rawPayload }) as Prisma.InputJsonValue,
        },
        update: {
          rawText: normalized.transcript,
          extractedRsvpStatus: extractedRsvp,
        },
      });

      if (extractedRsvp) {
        await prisma.rsvp.upsert({
          where: { guestId: attemptMeta.callJob.guestId },
          create: {
            userId: attemptMeta.userId,
            eventId: attemptMeta.callJob.eventId,
            guestId: attemptMeta.callJob.guestId,
            latestCallAttemptId: attempt.id,
            status: extractedRsvp,
            source: "AI_EXTRACTED",
            needsManualReview: extractedRsvp === "UNCLEAR",
            respondedAt: new Date(),
          },
          update: {
            latestCallAttemptId: attempt.id,
            status: extractedRsvp,
            source: "AI_EXTRACTED",
            needsManualReview: extractedRsvp === "UNCLEAR",
            respondedAt: new Date(),
          },
        });
      }
    }
  }

  await webhooksRepository.markWebhookEventProcessed(webhookEvent.id, {
    callAttemptId: attempt.id,
    processedAt: new Date(),
  });

  // Postpaid usage metering (idempotent per execution_id) & sequential batch progression.
  if (TERMINAL_STATUSES.has(normalized.status)) {
    const attemptMeta = await prisma.callAttempt.findUnique({
      where: { id: attempt.id },
      select: {
        userId: true,
        endedAt: true,
        durationSeconds: true,
        callJob: { select: { id: true, eventId: true, guestId: true } },
      },
    });

    const durationSeconds = normalized.durationSeconds ?? attemptMeta?.durationSeconds ?? 0;
    if (
      normalized.status === "COMPLETED" &&
      durationSeconds > 0 &&
      normalized.providerCallId &&
      attemptMeta
    ) {
      try {
        const rawObj =
          normalized.rawPayload && typeof normalized.rawPayload === "object"
            ? (normalized.rawPayload as Record<string, unknown>)
            : null;
        const rawCost =
          typeof rawObj?.total_cost === "number" ? Math.round(rawObj.total_cost * 100) : null;
        await recordCallUsage({
          userId: attemptMeta.userId,
          eventId: attemptMeta.callJob.eventId,
          guestId: attemptMeta.callJob.guestId,
          callJobId: attemptMeta.callJob.id,
          callAttemptId: attempt.id,
          providerExecutionId: normalized.providerCallId,
          billableSeconds: durationSeconds,
          completedAt: attemptMeta.endedAt ?? new Date(),
          providerCostPaise: rawCost,
        });
      } catch (err) {
        logger.warn("Postpaid usage metering skipped on Bolna webhook", {
          callJobId: attempt.callJobId,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    try {
      await notifySequentialCallTerminal({
        callJobId: attempt.callJobId,
        status: normalized.status,
        errorMessage: normalized.errorMessage ?? null,
      });
    } catch (err) {
      logger.warn("Sequential webhook advance enqueue failed; polling fallback will recover", {
        callJobId: attempt.callJobId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return ok(
    {
      accepted: true,
      duplicate: false,
      ignoredOutOfOrder,
      webhookEventId: webhookEvent.id,
      callAttemptId: attempt.id,
      resultingStatus: shouldUpdateAttempt ? normalized.status : attempt.status,
    },
    200
  );
});
