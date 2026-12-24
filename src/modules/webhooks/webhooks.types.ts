import type { CallStatus } from "@/shared/types/common";

export interface NormalizedExotelWebhook {
  provider: "exotel";
  providerEventId: string;
  providerCallSid: string;
  status: CallStatus;
  eventType: string;
  durationSeconds: number | null;
  errorCode: string | null;
  errorMessage: string | null;
  rawPayload: Record<string, unknown>;
}

export interface ProcessWebhookResult {
  accepted: boolean;
  duplicate: boolean;
  ignoredOutOfOrder: boolean;
  webhookEventId: string;
  callAttemptId: string | null;
  callJobId: string | null;
  resultingStatus: CallStatus | null;
}
