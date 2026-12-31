import type { CallStatus } from "@/types/common";

export interface NormalizedExotelWebhook {
  provider: "exotel" | "bolna" | "plivo";
  providerEventId: string;
  providerCallSid: string;
  status: CallStatus;
  eventType: string;
  durationSeconds: number | null;
  errorCode: string | null;
  errorMessage: string | null;
  /** Conversation text, when the provider sends one. */
  transcript?: string | null;
  /** What the guest said about coming, read from the provider's extraction. */
  rsvp?: ExtractedRsvp | null;
  detectedLanguage?: string | null;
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

export interface ExtractedRsvp {
  status: "CONFIRMED" | "DECLINED" | "MAYBE" | "CALLBACK_REQUESTED" | "UNCLEAR";
  headcount: number | null;
  /** 0 to 1. */
  confidence: number | null;
}
