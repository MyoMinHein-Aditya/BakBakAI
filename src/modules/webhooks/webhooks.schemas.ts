import { z } from "zod";
import { ValidationError } from "@/shared/errors/errors";
import type { NormalizedExotelWebhook } from "@/modules/webhooks/webhooks.types";
import type { CallStatus } from "@/shared/types/common";

const rawExotelStatusSchema = z
  .object({
    providerEventId: z.string().min(1).optional(),
    EventId: z.string().min(1).optional(),
    eventId: z.string().min(1).optional(),
    providerCallSid: z.string().min(1).optional(),
    CallSid: z.string().min(1).optional(),
    callSid: z.string().min(1).optional(),
    status: z.string().min(1).optional(),
    Status: z.string().min(1).optional(),
    EventType: z.string().min(1).optional(),
    eventType: z.string().min(1).optional(),
    durationSeconds: z.coerce.number().int().min(0).optional(),
    Duration: z.coerce.number().int().min(0).optional(),
    ConversationDuration: z.coerce.number().int().min(0).optional(),
    errorCode: z.string().optional(),
    ErrorCode: z.string().optional(),
    errorMessage: z.string().optional(),
    ErrorMessage: z.string().optional(),
  })
  .passthrough();

const STATUS_MAP: Record<string, CallStatus> = {
  queued: "QUEUED",
  initiated: "INITIATED",
  ringing: "RINGING",
  "in-progress": "ANSWERED",
  in_progress: "ANSWERED",
  answered: "ANSWERED",
  completed: "COMPLETED",
  failed: "FAILED",
  busy: "BUSY",
  "no-answer": "NO_ANSWER",
  no_answer: "NO_ANSWER",
  noanswer: "NO_ANSWER",
  canceled: "CANCELLED",
  cancelled: "CANCELLED",
};

export function mapProviderStatusToCallStatus(rawStatus: string): CallStatus {
  const normalized = rawStatus.trim().toLowerCase();
  const mapped = STATUS_MAP[normalized];
  if (!mapped) {
    throw new ValidationError(`Unsupported Exotel call status: ${rawStatus}`);
  }
  return mapped;
}

export function parseExotelWebhookPayload(input: unknown): NormalizedExotelWebhook {
  const parsed = rawExotelStatusSchema.safeParse(input);
  if (!parsed.success) {
    throw new ValidationError("Invalid Exotel webhook payload", parsed.error.flatten());
  }

  const data = parsed.data;
  const providerCallSid = data.providerCallSid ?? data.CallSid ?? data.callSid;
  if (!providerCallSid) {
    throw new ValidationError("Missing CallSid / providerCallSid in webhook payload");
  }

  const rawStatus = data.status ?? data.Status;
  if (!rawStatus) {
    throw new ValidationError("Missing Status / status in webhook payload");
  }

  const status = mapProviderStatusToCallStatus(rawStatus);
  const providerEventId =
    data.providerEventId ?? data.EventId ?? data.eventId ?? `${providerCallSid}:${status}`;

  return {
    provider: "exotel",
    providerEventId,
    providerCallSid,
    status,
    eventType: data.eventType ?? data.EventType ?? `call.${status.toLowerCase()}`,
    durationSeconds: data.durationSeconds ?? data.ConversationDuration ?? data.Duration ?? null,
    errorCode: data.errorCode ?? data.ErrorCode ?? null,
    errorMessage: data.errorMessage ?? data.ErrorMessage ?? null,
    rawPayload: data as Record<string, unknown>,
  };
}
