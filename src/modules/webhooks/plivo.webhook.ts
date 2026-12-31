import { ValidationError } from "@/lib/errors";
import type { NormalizedExotelWebhook } from "@/modules/webhooks/webhooks.types";

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

/**
 * Plivo's hangup callback (form-encoded). RequestUUID is the id BakBak stored when it placed the
 * call, so it is the key that finds the attempt. CallUUID is the idempotency key for the event.
 * A call with no AnswerTime was never picked up, so it is NO_ANSWER and not billed.
 */
export function parsePlivoHangupWebhook(input: Record<string, unknown>): NormalizedExotelWebhook {
  const requestUuid = text(input.RequestUUID);
  const callUuid = text(input.CallUUID);
  const providerCallSid = requestUuid ?? callUuid;
  if (!providerCallSid || !callUuid) {
    throw new ValidationError("Missing RequestUUID / CallUUID in Plivo webhook payload");
  }

  const answerTime = text(input.AnswerTime);
  const endTime = text(input.EndTime);
  const answered = answerTime !== null;

  let durationSeconds: number | null = null;
  if (answered && endTime) {
    // Plivo sends "YYYY-MM-DD HH:MM:SS" in UTC; the exact format is not confirmed on a live call.
    const start = Date.parse(answerTime.replace(" ", "T") + "Z");
    const end = Date.parse(endTime.replace(" ", "T") + "Z");
    if (Number.isFinite(start) && Number.isFinite(end) && end >= start) {
      durationSeconds = Math.round((end - start) / 1000);
    }
  }

  return {
    provider: "plivo",
    providerEventId: `${callUuid}:${text(input.Event) ?? "Hangup"}`,
    providerCallSid,
    status: answered ? "COMPLETED" : "NO_ANSWER",
    eventType: "call.hangup",
    durationSeconds,
    errorCode: null,
    errorMessage: null,
    rawPayload: input,
  };
}
