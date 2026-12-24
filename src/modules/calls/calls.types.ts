import type { CallStatus, RsvpStatus } from "@/types/common";

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface StartCampaignInput {
  maxDemoGuests?: number;
  guestIds?: string[];
}

export interface ListCallsQuery {
  campaignId?: string;
  eventId?: string;
  status?: CallStatus;
  page: number;
  limit: number;
}

export interface CallAttemptSummary {
  id: string;
  attemptNo: number;
  idempotencyKey: string;
  provider: string;
  providerCallSid: string | null;
  status: CallStatus;
  durationSeconds: number | null;
  startedAt: Date | null;
  endedAt: Date | null;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: Date;
}

export interface CallJobListItem {
  id: string;
  userId: string;
  eventId: string;
  campaignId: string;
  guestId: string;
  idempotencyKey: string;
  status: CallStatus;
  attemptCount: number;
  maxAttempts: number;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
  completedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  guest: {
    id: string;
    name: string | null;
    phoneE164: string;
    rsvp: {
      id: string;
      status: RsvpStatus;
      source: string;
      needsManualReview: boolean;
    } | null;
  };
  campaign: {
    id: string;
    name: string;
  };
  event: {
    id: string;
    title: string;
  };
  attempts: CallAttemptSummary[];
}

export interface CallJobDetail extends CallJobListItem {
  attempts: Array<
    CallAttemptSummary & {
      transcript: {
        id: string;
        provider: string;
        rawText: string;
        detectedLanguage: string | null;
        extractedRsvpStatus: RsvpStatus | null;
        confidence: number | null;
        createdAt: Date;
      } | null;
    }
  >;
}

export interface StartCampaignResult {
  campaign: {
    id: string;
    eventId: string;
    name: string;
    status: string;
    startedAt: Date | null;
  };
  jobsCreated: number;
  jobsExecuted: number;
  queueBackend: "bullmq" | "db-fallback";
  mode: "DEMO_SIMULATION" | "LIVE_PROVIDER";
  provider: string;
  /** Agent created or updated in the provider account (Bolna). */
  agentId: string | null;
}
