import { z } from "zod";
import { ValidationError } from "@/lib/errors";
import type { ExtractedRsvp, NormalizedExotelWebhook } from "@/modules/webhooks/webhooks.types";
import type { CallStatus } from "@/types/common";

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

const rawBolnaExecutionSchema = z
  .object({
    id: z.string().min(1),
    status: z.string().min(1),
    conversation_duration: z.coerce.number().min(0).nullish(),
    termination_reason: z.string().nullish(),
    error_message: z.string().nullish(),
    transcript: z.string().nullish(),
    extracted_data: z.unknown().optional(),
    telephony_data: z
      .object({ duration: z.coerce.number().min(0).nullish() })
      .passthrough()
      .nullish(),
  })
  .passthrough();

const BOLNA_STATUS_MAP: Record<string, CallStatus> = {
  scheduled: "QUEUED",
  queued: "QUEUED",
  rescheduled: "QUEUED",
  initiated: "INITIATED",
  ringing: "RINGING",
  "in-progress": "ANSWERED",
  "call-disconnected": "ANSWERED",
  completed: "COMPLETED",
  busy: "BUSY",
  "no-answer": "NO_ANSWER",
  canceled: "CANCELLED",
  stopped: "CANCELLED",
  failed: "FAILED",
  error: "FAILED",
  "balance-low": "FAILED",
};

function readExtraction(data: unknown, category: string, name: string) {
  if (!data || typeof data !== "object") return null;
  const group = (data as Record<string, unknown>)[category];
  if (!group || typeof group !== "object") return null;
  const item = (group as Record<string, unknown>)[name];
  if (!item || typeof item !== "object") return null;
  return item as { objective?: unknown; subjective?: unknown; confidence?: unknown; status?: unknown };
}

const RSVP_ANSWERS: Record<string, ExtractedRsvp["status"]> = {
  yes: "CONFIRMED",
  no: "DECLINED",
  maybe: "MAYBE",
  callback: "CALLBACK_REQUESTED",
  na: "UNCLEAR",
};

/** Turns Bolna's extracted_data into an RSVP answer. Null while Bolna has not finished extracting. */
export function parseExtractedRsvp(extracted: unknown): ExtractedRsvp | null {
  const attending = readExtraction(extracted, "RSVP", "Attending");
  if (!attending || attending.status === "skipped" || typeof attending.objective !== "string") {
    return null;
  }
  const status = RSVP_ANSWERS[attending.objective.trim().toLowerCase()];
  if (!status) return null;

  const count = readExtraction(extracted, "RSVP", "Guest_Count");
  const parsed = count ? Number.parseInt(String(count.subjective ?? ""), 10) : Number.NaN;
  const headcount = Number.isFinite(parsed) && parsed >= 0 && parsed <= 50 ? parsed : null;
  const confidence = typeof attending.confidence === "number" ? attending.confidence : null;

  return { status, headcount: status === "DECLINED" ? 0 : headcount, confidence };
}

/**
 * Reads a Bolna execution object. The webhook body and `GET /executions/{id}` use the same shape.
 * A call Bolna calls "completed" that nobody picked up is reported as no answer or busy.
 */
export function parseBolnaExecution(input: unknown): NormalizedExotelWebhook {
  const parsed = rawBolnaExecutionSchema.safeParse(input);
  if (!parsed.success) {
    throw new ValidationError("Invalid Bolna execution payload", parsed.error.flatten());
  }
  const data = parsed.data;

  const rawStatus = data.status.trim().toLowerCase();
  let status = BOLNA_STATUS_MAP[rawStatus];
  if (!status) {
    throw new ValidationError(`Unsupported Bolna call status: ${data.status}`);
  }
  const reason = data.termination_reason?.toLowerCase() ?? null;
  if (status === "COMPLETED" && reason === "no_answer") {
    status = "NO_ANSWER";
  } else if (status === "COMPLETED" && reason === "busy") {
    status = "BUSY";
  }

  const durationSeconds = Math.round(data.conversation_duration ?? data.telephony_data?.duration ?? 0);
  const transcript = data.transcript?.trim() || null;

  // A guest who only said hello and hung up has not answered. Ignore the extraction then,
  // because the model can guess an answer from a greeting such as "okay".
  const guestTurns = (transcript ?? "").split("\n").filter((line) => line.startsWith("user:")).length;
  const rsvp =
    status === "COMPLETED" && guestTurns >= 2 ? parseExtractedRsvp(data.extracted_data) : null;

  return {
    provider: "bolna",
    // A second delivery of the same status is new when it now carries the extraction.
    providerEventId: `${data.id}:${rawStatus}${rsvp ? ":rsvp" : ""}`,
    providerCallSid: data.id,
    status,
    eventType: `call.${rawStatus}`,
    durationSeconds: status === "COMPLETED" ? durationSeconds : null,
    errorCode: status === "FAILED" ? `BOLNA_${rawStatus.toUpperCase().replace(/[^A-Z]/g, "_")}` : null,
    errorMessage: data.error_message ?? (status === "FAILED" ? `Bolna reported ${rawStatus}` : null),
    transcript,
    rsvp,
    detectedLanguage: null,
    rawPayload: data as Record<string, unknown>,
  };
}
