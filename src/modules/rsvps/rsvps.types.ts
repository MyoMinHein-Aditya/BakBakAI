import type { RsvpStatus } from "@/shared/types/common";

export interface ListRsvpsQuery {
  eventId?: string;
  status?: RsvpStatus;
  needsManualReview?: boolean;
  page: number;
  limit: number;
}

export interface UpdateRsvpInput {
  status: RsvpStatus;
  partySize?: number | null;
  headcount?: number | null;
  notes?: string | null;
}

export interface RsvpRecord {
  id: string;
  userId: string;
  eventId: string;
  guestId: string;
  latestCallAttemptId: string | null;
  status: RsvpStatus;
  source: string;
  needsManualReview: boolean;
  headcount: number | null;
  notes: string | null;
  respondedAt: Date | null;
  reviewedByUserId: string | null;
  reviewedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  guest?: {
    id: string;
    name: string | null;
    phoneE164: string;
  };
  event?: {
    id: string;
    title: string;
  };
  latestCallAttempt?: {
    id: string;
    status: string;
    endedAt: Date | null;
  } | null;
}

export interface RsvpPaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}
