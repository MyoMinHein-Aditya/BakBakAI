import { timingSafeEqual } from "node:crypto";
import { UnauthorizedError } from "@/shared/errors/errors";
import { parseExotelWebhookPayload } from "@/modules/webhooks/webhooks.schemas";
import {
  createPrismaWebhooksRepository,
  type WebhooksRepository,
} from "@/modules/webhooks/webhooks.repository";
import type { ProcessWebhookResult } from "@/modules/webhooks/webhooks.types";
import type { CallStatus } from "@/shared/types/common";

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

function constantTimeMatch(expected: string, actual: string): boolean {
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(actual, "utf8");
  if (a.length !== b.length) {
    return false;
  }
  return timingSafeEqual(a, b);
}

export function verifyExotelWebhookSecret(
  headers: Headers,
  configuredSecret = process.env.EXOTEL_WEBHOOK_SECRET,
  nodeEnv = process.env.NODE_ENV
): void {
  const secret = configuredSecret?.trim();
  if (!secret) {
    if (nodeEnv === "production") {
      throw new UnauthorizedError("Webhook secret is not configured");
    }
    return;
  }

  const headerSecret =
    headers.get("x-exotel-webhook-secret") ??
    headers.get("x-webhook-secret") ??
    (() => {
      const auth = headers.get("authorization");
      if (auth && auth.toLowerCase().startsWith("bearer ")) {
        return auth.slice(7).trim();
      }
      return null;
    })();

  if (!headerSecret || !constantTimeMatch(secret, headerSecret)) {
    throw new UnauthorizedError("Invalid Exotel webhook secret");
  }
}

export interface WebhooksService {
  processExotelStatusWebhook(
    headers: Headers,
    payload: unknown
  ): Promise<ProcessWebhookResult>;
}

export function createWebhooksService(
  repository: WebhooksRepository = createPrismaWebhooksRepository()
): WebhooksService {
  return {
    async processExotelStatusWebhook(headers, rawPayload) {
      verifyExotelWebhookSecret(headers);

      const normalized = parseExotelWebhookPayload(rawPayload);

      const existing = await repository.findWebhookEvent(
        normalized.provider,
        normalized.providerEventId
      );

      if (existing && existing.processedAt !== null) {
        return {
          accepted: true,
          duplicate: true,
          ignoredOutOfOrder: false,
          webhookEventId: existing.id,
          callAttemptId: existing.callAttemptId,
          callJobId: null,
          resultingStatus: null,
        };
      }

      const webhookEvent =
        existing ??
        (await repository.createWebhookEvent({
          provider: normalized.provider,
          providerEventId: normalized.providerEventId,
          providerCallSid: normalized.providerCallSid,
          eventType: normalized.eventType,
          payload: normalized.rawPayload,
        }));

      const attempt = await repository.findCallAttemptBySid(normalized.providerCallSid);
      if (!attempt) {
        await repository.markWebhookEventProcessed(webhookEvent.id, {
          callAttemptId: null,
          processedAt: new Date(),
          processingError: "CallAttempt not found for providerCallSid",
        });

        return {
          accepted: true,
          duplicate: false,
          ignoredOutOfOrder: false,
          webhookEventId: webhookEvent.id,
          callAttemptId: null,
          callJobId: null,
          resultingStatus: null,
        };
      }

      const incomingRank = STATUS_RANK[normalized.status];
      const attemptRank = STATUS_RANK[attempt.status];
      const jobRank = STATUS_RANK[attempt.callJob.status];

      const shouldUpdateAttempt = incomingRank > attemptRank;
      const shouldUpdateJob = incomingRank > jobRank;
      const ignoredOutOfOrder = !shouldUpdateAttempt && !shouldUpdateJob;

      if (shouldUpdateAttempt || shouldUpdateJob) {
        await repository.updateCallAttemptAndJob({
          callAttemptId: attempt.id,
          callJobId: attempt.callJobId,
          updateAttempt: shouldUpdateAttempt,
          updateJob: shouldUpdateJob,
          status: normalized.status,
          durationSeconds: normalized.durationSeconds,
          errorCode: normalized.errorCode,
          errorMessage: normalized.errorMessage,
          isTerminal: TERMINAL_STATUSES.has(normalized.status),
        });
      }

      await repository.markWebhookEventProcessed(webhookEvent.id, {
        callAttemptId: attempt.id,
        processedAt: new Date(),
      });

      return {
        accepted: true,
        duplicate: false,
        ignoredOutOfOrder,
        webhookEventId: webhookEvent.id,
        callAttemptId: attempt.id,
        callJobId: attempt.callJobId,
        resultingStatus: shouldUpdateAttempt ? normalized.status : attempt.status,
      };
    },
  };
}
