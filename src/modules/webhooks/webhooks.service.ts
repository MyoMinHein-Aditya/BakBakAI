import { parsePlivoHangupWebhook } from "@/modules/webhooks/plivo.webhook";
import { walletCallBilling, type CallBilling } from "@/modules/wallet";
import { getAccountAccessStatus } from "@/modules/wallet/access";
import { deductTrialCreditForCompletedCall } from "@/modules/wallet/trial";
import { timingSafeEqual } from "node:crypto";
import { UnauthorizedError } from "@/lib/errors";
import {
  parseBolnaExecution,
  parseExotelWebhookPayload,
} from "@/modules/webhooks/webhooks.schemas";
import {
  createPrismaWebhooksRepository,
  type WebhooksRepository,
} from "@/modules/webhooks/webhooks.repository";
import type {
  ExtractedRsvp,
  NormalizedExotelWebhook,
  ProcessWebhookResult,
} from "@/modules/webhooks/webhooks.types";
import type { CallStatus } from "@/types/common";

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
  nodeEnv = process.env.NODE_ENV,
  urlToken: string | null = null
): void {
  const secret = configuredSecret?.trim();
  if (!secret) {
    if (nodeEnv === "production") {
      throw new UnauthorizedError("Webhook secret is not configured");
    }
    return;
  }

  // Exotel cannot sign its callbacks, so the secret travels as ?token= in the callback URL.
  const headerSecret =
    urlToken ??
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

/**
 * Bolna cannot sign its calls, so the secret travels as `?token=` in the webhook URL
 * (BakBak sets this when it creates the agent) or as a custom header.
 */
export function verifyBolnaWebhookSecret(
  headers: Headers,
  urlToken: string | null,
  configuredSecret = process.env.BOLNA_WEBHOOK_SECRET,
  nodeEnv = process.env.NODE_ENV
): void {
  const secret = configuredSecret?.trim();
  if (!secret) {
    if (nodeEnv === "production") {
      throw new UnauthorizedError("Webhook secret is not configured");
    }
    return;
  }

  const auth = headers.get("authorization");
  const provided =
    urlToken ??
    headers.get("x-webhook-secret") ??
    (auth && auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : null);

  if (!provided || !constantTimeMatch(secret, provided)) {
    throw new UnauthorizedError("Invalid Bolna webhook secret");
  }
}

export interface WebhooksService {
  processExotelStatusWebhook(
    headers: Headers,
    payload: unknown,
    urlToken?: string | null
  ): Promise<ProcessWebhookResult>;
  /**
   * What the voice bridge learned on a finished call: the transcript and the guest's answer.
   * It never changes the call status or billing. Exotel's own callback does that.
   */
  recordBridgeOutcome(input: {
    providerCallSid: string;
    provider?: "exotel" | "plivo";
    transcript: string | null;
    rsvp: ExtractedRsvp | null;
    endReason: string | null;
  }): Promise<{ recorded: boolean }>;
  /** Bolna call update posted to our webhook URL. */
  processBolnaWebhook(
    headers: Headers,
    urlToken: string | null,
    payload: unknown
  ): Promise<ProcessWebhookResult>;
  /** The same update read from `GET /executions/{id}` instead of a webhook. Already trusted. */
  processBolnaExecution(execution: unknown): Promise<ProcessWebhookResult>;
  /** Plivo hangup callback. The caller must verify the Plivo signature first. */
  processPlivoHangupWebhook(payload: Record<string, unknown>): Promise<ProcessWebhookResult>;
}

export function createWebhooksService(
  repository: WebhooksRepository = createPrismaWebhooksRepository(),
  billing: Pick<CallBilling, "chargeCompletedCall"> = walletCallBilling
): WebhooksService {
  async function applyWebhook(normalized: NormalizedExotelWebhook): Promise<ProcessWebhookResult> {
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

      let webhookEvent = existing;
      if (!webhookEvent) {
        try {
          webhookEvent = await repository.createWebhookEvent({
            provider: normalized.provider,
            providerEventId: normalized.providerEventId,
            providerCallSid: normalized.providerCallSid,
            eventType: normalized.eventType,
            payload: normalized.rawPayload,
          });
        } catch (error) {
          const isUniqueViolation =
            typeof error === "object" &&
            error !== null &&
            "code" in error &&
            (error as { code?: unknown }).code === "P2002";
          if (!isUniqueViolation) {
            throw error;
          }
          const raced = await repository.findWebhookEvent(
            normalized.provider,
            normalized.providerEventId
          );
          if (!raced) {
            throw error;
          }
          if (raced.processedAt !== null) {
            return {
              accepted: true,
              duplicate: true,
              ignoredOutOfOrder: false,
              webhookEventId: raced.id,
              callAttemptId: raced.callAttemptId,
              callJobId: null,
              resultingStatus: null,
            };
          }
          webhookEvent = raced;
        }
      }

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

      // Trial calls deduct 1 trial credit atomically on connected completion; paid calls bill per minute.
      if (
        (normalized.provider === "bolna" ||
          normalized.provider === "exotel" ||
          normalized.provider === "plivo") &&
        normalized.status === "COMPLETED" &&
        normalized.durationSeconds &&
        normalized.durationSeconds > 0
      ) {
        const access = await getAccountAccessStatus(attempt.userId).catch(() => null);
        if (access && !access.isInternalTeam && !access.topupVerified) {
          await deductTrialCreditForCompletedCall({
            userId: attempt.userId,
            callAttemptId: attempt.id,
            durationSeconds: normalized.durationSeconds,
          });
        } else {
          await billing.chargeCompletedCall({
            userId: attempt.userId,
            callAttemptId: attempt.id,
            durationSeconds: normalized.durationSeconds,
          });
        }
      }

      // Bolna sends the extraction after the "completed" update, so a repeat of that status counts too.
      if (normalized.status === "COMPLETED" && (shouldUpdateAttempt || normalized.rsvp)) {
        await repository.recordCallOutcome({
          rsvp: normalized.rsvp ?? null,
          userId: attempt.userId,
          eventId: attempt.callJob.eventId,
          guestId: attempt.callJob.guestId,
          callAttemptId: attempt.id,
          provider: normalized.provider,
          transcript: normalized.transcript ?? null,
          detectedLanguage: normalized.detectedLanguage ?? null,
          rawPayload: normalized.rawPayload,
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
  }

  return {
    async recordBridgeOutcome(input) {
      const attempt = await repository.findCallAttemptBySid(input.providerCallSid);
      if (!attempt) {
        return { recorded: false };
      }
      // A guest who only said hello has not answered: ignore a guessed UNCLEAR extraction,
      // but preserve an explicit CONFIRMED / DECLINED / MAYBE response even on Turn 1.
      const guestTurns = (input.transcript ?? "")
        .split("\n")
        .filter((line) => line.startsWith("user:")).length;
      const isExplicitRsvp =
        input.rsvp &&
        (input.rsvp.status === "CONFIRMED" ||
          input.rsvp.status === "DECLINED" ||
          input.rsvp.status === "MAYBE");
      const rsvp =
        guestTurns >= 2 || (guestTurns >= 1 && isExplicitRsvp) ? input.rsvp : null;
      await repository.recordCallOutcome({
        rsvp,
        userId: attempt.userId,
        eventId: attempt.callJob.eventId,
        guestId: attempt.callJob.guestId,
        callAttemptId: attempt.id,
        provider: input.provider ?? "exotel",
        transcript: input.transcript,
        detectedLanguage: "hi-IN",
        rawPayload: { source: "voice-bridge", endReason: input.endReason },
      });
      // If the call actually connected on the voice bridge (answeredAt is set), compute duration
      // and ensure trial credit deduction runs idempotently even if provider StatusCallback is delayed/missing.
      const isConnectedOnBridge = Boolean(attempt.answeredAt);
      const computedDurationSeconds =
        attempt.durationSeconds && attempt.durationSeconds > 0
          ? attempt.durationSeconds
          : isConnectedOnBridge && attempt.answeredAt
            ? Math.max(1, Math.round(((attempt.endedAt?.getTime() ?? Date.now()) - attempt.answeredAt.getTime()) / 1000))
            : null;
      if (isConnectedOnBridge && computedDurationSeconds && computedDurationSeconds > 0) {
        const isAlreadyTerminal = TERMINAL_STATUSES.has(attempt.status);
        if (!isAlreadyTerminal || !attempt.durationSeconds) {
          await repository.updateCallAttemptAndJob({
            callAttemptId: attempt.id,
            callJobId: attempt.callJobId,
            updateAttempt: !isAlreadyTerminal || !attempt.durationSeconds,
            updateJob: !TERMINAL_STATUSES.has(attempt.callJob.status),
            status: "COMPLETED",
            durationSeconds: computedDurationSeconds,
            errorCode: null,
            errorMessage: null,
            isTerminal: true,
          });
        }
        const access = await getAccountAccessStatus(attempt.userId).catch(() => null);
        if (access && !access.isInternalTeam && !access.topupVerified) {
          await deductTrialCreditForCompletedCall({
            userId: attempt.userId,
            callAttemptId: attempt.id,
            durationSeconds: computedDurationSeconds,
          }).catch(() => undefined);
        }
      }
      return { recorded: true };
    },

    async processExotelStatusWebhook(headers, rawPayload, urlToken = null) {
      verifyExotelWebhookSecret(
        headers,
        process.env.EXOTEL_WEBHOOK_SECRET,
        process.env.NODE_ENV,
        urlToken
      );
      return applyWebhook(parseExotelWebhookPayload(rawPayload));
    },

    async processBolnaWebhook(headers, urlToken, rawPayload) {
      verifyBolnaWebhookSecret(headers, urlToken);
      return applyWebhook(parseBolnaExecution(rawPayload));
    },

    async processPlivoHangupWebhook(payload) {
      return applyWebhook(parsePlivoHangupWebhook(payload));
    },

    async processBolnaExecution(execution) {
      return applyWebhook(parseBolnaExecution(execution));
    },
  };
}
