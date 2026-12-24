import type { Prisma } from "@prisma/client";
import { prisma } from "@/infrastructure/database/prisma";
import type { CallStatus } from "@/shared/types/common";

export interface WebhookEventRecord {
  id: string;
  provider: string;
  providerEventId: string;
  callAttemptId: string | null;
  processedAt: Date | null;
}

export interface WebhookCallAttemptRecord {
  id: string;
  callJobId: string;
  status: CallStatus;
  durationSeconds: number | null;
  callJob: {
    id: string;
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
          callJobId: true,
          status: true,
          durationSeconds: true,
          callJob: {
            select: {
              id: true,
              status: true,
              completedAt: true,
            },
          },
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
