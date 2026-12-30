import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { CallStatus, RsvpStatus } from "@/types/common";

export interface WebhookEventRecord {
  id: string;
  provider: string;
  providerEventId: string;
  callAttemptId: string | null;
  processedAt: Date | null;
}

export interface WebhookCallAttemptRecord {
  id: string;
  userId: string;
  callJobId: string;
  status: CallStatus;
  durationSeconds: number | null;
  callJob: {
    id: string;
    eventId: string;
    guestId: string;
    status: CallStatus;
    completedAt: Date | null;
  };
}

export interface WebhooksRepository {
  findWebhookEvent(provider: string, providerEventId: string): Promise<WebhookEventRecord | null>;
  createWebhookEvent(data: {
    provider: string;
    providerEventId: string;
    providerCallSid: string;
    eventType: string;
    payload: Record<string, unknown>;
  }): Promise<WebhookEventRecord>;
  markWebhookEventProcessed(
    webhookEventId: string,
    data: {
      callAttemptId: string | null;
      processedAt: Date;
      processingError?: string | null;
    }
  ): Promise<void>;
  findCallAttemptBySid(providerCallSid: string): Promise<WebhookCallAttemptRecord | null>;
  /**
   * Saves what was said on a finished call and flags the guest's reply for the host to review.
   * It never marks anyone as coming or not coming.
   */
  recordCallOutcome(data: {
    userId: string;
    eventId: string;
    guestId: string;
    callAttemptId: string;
    provider: string;
    transcript: string | null;
    detectedLanguage: string | null;
    rawPayload: Record<string, unknown>;
    /** What the guest said, when the provider has extracted it. */
    rsvp: { status: RsvpStatus; headcount: number | null; confidence: number | null } | null;
  }): Promise<void>;
  updateCallAttemptAndJob(data: {
    callAttemptId: string;
    callJobId: string;
    updateAttempt: boolean;
    updateJob: boolean;
    status: CallStatus;
    durationSeconds: number | null;
    errorCode: string | null;
    errorMessage: string | null;
    isTerminal: boolean;
  }): Promise<void>;
}

export function createPrismaWebhooksRepository(): WebhooksRepository {
  return {
    async findWebhookEvent(provider, providerEventId) {
      return prisma.webhookEvent.findUnique({
        where: {
          provider_providerEventId: {
            provider,
            providerEventId,
          },
        },
        select: {
          id: true,
          provider: true,
          providerEventId: true,
          callAttemptId: true,
          processedAt: true,
        },
      });
    },

    async createWebhookEvent(data) {
      return prisma.webhookEvent.create({
        data: {
          provider: data.provider,
          providerEventId: data.providerEventId,
          providerCallSid: data.providerCallSid,
          eventType: data.eventType,
          payload: data.payload as Prisma.InputJsonValue,
        },
        select: {
          id: true,
          provider: true,
          providerEventId: true,
          callAttemptId: true,
          processedAt: true,
        },
      });
    },

    async markWebhookEventProcessed(webhookEventId, data) {
      await prisma.webhookEvent.update({
        where: { id: webhookEventId },
        data: {
          callAttemptId: data.callAttemptId,
          processedAt: data.processedAt,
          processingError: data.processingError ?? null,
        },
      });
    },

    async findCallAttemptBySid(providerCallSid) {
      return prisma.callAttempt.findFirst({
        where: { providerCallSid },
        select: {
          id: true,
          userId: true,
          callJobId: true,
          status: true,
          durationSeconds: true,
          callJob: {
            select: {
              id: true,
              eventId: true,
              guestId: true,
              status: true,
              completedAt: true,
            },
          },
        },
      });
    },

    async recordCallOutcome(data) {
      if (data.transcript || data.rsvp) {
        await prisma.transcript.upsert({
          where: { callAttemptId: data.callAttemptId },
          update: {
            ...(data.transcript ? { rawText: data.transcript } : {}),
            rawPayload: data.rawPayload as Prisma.InputJsonValue,
            ...(data.rsvp ? { extractedRsvpStatus: data.rsvp.status, confidence: data.rsvp.confidence } : {}),
          },
          create: {
            userId: data.userId,
            callAttemptId: data.callAttemptId,
            provider: data.provider,
            rawText: data.transcript ?? "",
            detectedLanguage: data.detectedLanguage,
            extractedRsvpStatus: data.rsvp?.status ?? "UNCLEAR",
            confidence: data.rsvp?.confidence ?? null,
            rawPayload: data.rawPayload as Prisma.InputJsonValue,
          },
        });
      }

      const existing = await prisma.rsvp.findUnique({
        where: { guestId: data.guestId },
        select: { id: true, source: true },
      });
      // A host's own answer is never overwritten by the call.
      if (existing?.source === "HOST_MANUAL") {
        await prisma.rsvp.update({
          where: { id: existing.id },
          data: { latestCallAttemptId: data.callAttemptId },
        });
        return;
      }

      const extracted = data.rsvp && data.rsvp.status !== "UNCLEAR" ? data.rsvp : null;
      const fields = {
        latestCallAttemptId: data.callAttemptId,
        needsManualReview: false,
        ...(extracted
          ? {
              status: extracted.status,
              source: "AI_EXTRACTED" as const,
              headcount: extracted.headcount,
              respondedAt: new Date(),
            }
          : {}),
      };

      if (existing) {
        await prisma.rsvp.update({ where: { id: existing.id }, data: fields });
        return;
      }
      await prisma.rsvp.create({
        data: {
          userId: data.userId,
          eventId: data.eventId,
          guestId: data.guestId,
          status: "PENDING",
          source: "SYSTEM_DEFAULT",
          ...fields,
        },
      });
    },

    async updateCallAttemptAndJob(data) {
      await prisma.$transaction(async (tx) => {
        if (data.updateAttempt) {
          await tx.callAttempt.update({
            where: { id: data.callAttemptId },
            data: {
              status: data.status,
              ...(data.durationSeconds !== null ? { durationSeconds: data.durationSeconds } : {}),
              ...(data.isTerminal ? { endedAt: new Date() } : {}),
              ...(data.errorCode ? { errorCode: data.errorCode } : {}),
              ...(data.errorMessage ? { errorMessage: data.errorMessage } : {}),
            },
          });
        }

        if (data.updateJob) {
          await tx.callJob.update({
            where: { id: data.callJobId },
            data: {
              status: data.status,
              ...(data.isTerminal ? { completedAt: new Date() } : {}),
              ...(data.errorCode ? { lastErrorCode: data.errorCode } : {}),
              ...(data.errorMessage ? { lastErrorMessage: data.errorMessage } : {}),
            },
          });
        }
      });
    },
  };
}
