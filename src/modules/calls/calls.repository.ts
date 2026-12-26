import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { createComplianceService } from "@/modules/compliance";
import type { DemoCallPersistence } from "@/modules/calls/demo-runner";
import type {
  CallJobDetail,
  CallJobListItem,
  ListCallsQuery,
} from "@/modules/calls/calls.types";
import type { CallStatus } from "@/types/common";

export interface CampaignWithEventRecord {
  id: string;
  userId: string;
  eventId: string;
  name: string;
  status: string;
  scriptTemplate: string | null;
  languageCode: string | null;
  metadata: unknown;
  startedAt: Date | null;
  voiceProfile: { speakerId: string; languageCode: string } | null;
  event: {
    id: string;
    title: string;
    startsAt: Date;
    venue: string | null;
    timezone: string;
    deletedAt: Date | null;
    scriptTemplate: string | null;
    languageCode: string | null;
    user: { name: string | null };
  };
}

export interface EligibleGuestRecord {
  id: string;
  userId: string;
  eventId: string;
  name: string | null;
  phoneE164: string;
  preferredLanguage: string | null;
}

export interface CallJobCreateRecord {
  id: string;
  userId: string;
  eventId: string;
  campaignId: string;
  guestId: string;
  idempotencyKey: string;
  status: CallStatus;
  attemptCount: number;
  maxAttempts: number;
}

export interface CallsRepository extends DemoCallPersistence {
  findCampaignById(campaignId: string): Promise<CampaignWithEventRecord | null>;
  findEligibleGuests(params: {
    userId: string;
    eventId: string;
    guestIds?: string[];
    limit: number;
  }): Promise<EligibleGuestRecord[]>;
  findOrCreateCallJob(data: {
    userId: string;
    eventId: string;
    campaignId: string;
    guestId: string;
    idempotencyKey: string;
    maxAttempts: number;
  }): Promise<{ job: CallJobCreateRecord; created: boolean }>;
  /** Merges keys into the campaign's metadata JSON, for example the Bolna agent id. */
  saveCampaignMetadata(campaignId: string, changes: Record<string, unknown>): Promise<void>;
  markCampaignActive(campaignId: string, startedAt: Date): Promise<{
    id: string;
    eventId: string;
    name: string;
    status: string;
    startedAt: Date | null;
  }>;
  completeCampaignIfDone?(campaignId: string): Promise<boolean>;
  listCallJobs(
    userId: string,
    query: ListCallsQuery
  ): Promise<{ items: CallJobListItem[]; total: number }>;
  findCallJobById(callId: string): Promise<CallJobDetail | null>;
}

const callJobListInclude = {
  guest: {
    select: {
      id: true,
      name: true,
      phoneE164: true,
      rsvp: {
        select: {
          id: true,
          status: true,
          source: true,
          needsManualReview: true,
        },
      },
    },
  },
  campaign: {
    select: {
      id: true,
      name: true,
    },
  },
  event: {
    select: {
      id: true,
      title: true,
    },
  },
  attempts: {
    orderBy: { attemptNo: "desc" as const },
    select: {
      id: true,
      attemptNo: true,
      idempotencyKey: true,
      provider: true,
      providerCallSid: true,
      status: true,
      durationSeconds: true,
      startedAt: true,
      endedAt: true,
      errorCode: true,
      errorMessage: true,
      createdAt: true,
    },
  },
} satisfies Prisma.CallJobInclude;

export function createPrismaCallsRepository(): CallsRepository {
  return {
    async findCampaignById(campaignId: string) {
      return prisma.campaign.findUnique({
        where: { id: campaignId },
        select: {
          id: true,
          userId: true,
          eventId: true,
          name: true,
          status: true,
          scriptTemplate: true,
          languageCode: true,
          metadata: true,
          startedAt: true,
          voiceProfile: { select: { speakerId: true, languageCode: true } },
          event: {
            select: {
              id: true,
              title: true,
              startsAt: true,
              venue: true,
              timezone: true,
              deletedAt: true,
              scriptTemplate: true,
              languageCode: true,
              user: { select: { name: true } },
            },
          },
        },
      });
    },

    async findEligibleGuests({ userId, eventId, guestIds, limit }) {
      const candidates = await prisma.guest.findMany({
        where: {
          userId,
          eventId,
          deletedAt: null,
          isEligible: true,
          ...(guestIds && guestIds.length > 0 ? { id: { in: guestIds } } : {}),
        },
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          userId: true,
          eventId: true,
          name: true,
          phoneE164: true,
          preferredLanguage: true,
        },
      });

      const complianceService = createComplianceService();
      const nonOptedOut = await complianceService.filterOutOptedOut(userId, candidates);
      return nonOptedOut.slice(0, limit);
    },

    async findOrCreateCallJob(data) {
      const existing = await prisma.callJob.findUnique({
        where: {
          campaignId_guestId: {
            campaignId: data.campaignId,
            guestId: data.guestId,
          },
        },
        select: {
          id: true,
          userId: true,
          eventId: true,
          campaignId: true,
          guestId: true,
          idempotencyKey: true,
          status: true,
          attemptCount: true,
          maxAttempts: true,
        },
      });

      if (existing) {
        return { job: existing, created: false };
      }

      const created = await prisma.callJob.create({
        data: {
          userId: data.userId,
          eventId: data.eventId,
          campaignId: data.campaignId,
          guestId: data.guestId,
          idempotencyKey: data.idempotencyKey,
          status: "QUEUED",
          attemptCount: 0,
          maxAttempts: data.maxAttempts,
        },
        select: {
          id: true,
          userId: true,
          eventId: true,
          campaignId: true,
          guestId: true,
          idempotencyKey: true,
          status: true,
          attemptCount: true,
          maxAttempts: true,
        },
      });

      return { job: created, created: true };
    },

    async saveCampaignMetadata(campaignId, changes) {
      const current = await prisma.campaign.findUnique({
        where: { id: campaignId },
        select: { metadata: true },
      });
      const existing =
        current?.metadata && typeof current.metadata === "object" && !Array.isArray(current.metadata)
          ? (current.metadata as Record<string, unknown>)
          : {};
      await prisma.campaign.update({
        where: { id: campaignId },
        data: { metadata: { ...existing, ...changes } as Prisma.InputJsonValue },
      });
    },

    async markCampaignActive(campaignId, startedAt) {
      return prisma.campaign.update({
        where: { id: campaignId },
        data: {
          status: "ACTIVE",
          startedAt,
        },
        select: {
          id: true,
          eventId: true,
          name: true,
          status: true,
          startedAt: true,
        },
      });
    },

    async completeCampaignIfDone(campaignId) {
      const openCount = await prisma.callJob.count({
        where: {
          campaignId,
          status: { in: ["QUEUED", "INITIATED", "RINGING", "ANSWERED"] },
        },
      });
      if (openCount > 0) {
        return false;
      }
      await prisma.campaign.updateMany({
        where: { id: campaignId, status: "ACTIVE" },
        data: { status: "COMPLETED", completedAt: new Date() },
      });
      return true;
    },

    async createAttempt(data) {
      return prisma.callAttempt.upsert({
        where: { idempotencyKey: data.idempotencyKey },
        update: {},
        create: {
          userId: data.userId,
          callJobId: data.callJobId,
          attemptNo: data.attemptNo,
          idempotencyKey: data.idempotencyKey,
          provider: data.provider,
          status: "INITIATED",
          startedAt: data.startedAt,
        },
        select: { id: true },
      });
    },

    async completeAttempt(attemptId, data) {
      await prisma.callAttempt.update({
        where: { id: attemptId },
        data: {
          provider: data.provider,
          providerCallSid: data.providerCallSid,
          status: data.status,
          durationSeconds: data.durationSeconds,
          endedAt: data.endedAt,
          errorCode: data.errorCode ?? null,
          errorMessage: data.errorMessage ?? null,
        },
      });
    },

    async createTranscript(data) {
      await prisma.transcript.upsert({
        where: { callAttemptId: data.callAttemptId },
        update: {},
        create: {
          userId: data.userId,
          callAttemptId: data.callAttemptId,
          provider: data.provider,
          rawText: data.rawText,
          detectedLanguage: data.detectedLanguage ?? null,
          extractedRsvpStatus: "UNCLEAR",
        },
      });
    },

    async ensurePendingRsvp(data) {
      const existing = await prisma.rsvp.findUnique({
        where: { guestId: data.guestId },
        select: { id: true, source: true },
      });

      if (existing) {
        await prisma.rsvp.update({
          where: { id: existing.id },
          data: {
            latestCallAttemptId: data.callAttemptId,
            // Never auto-confirm; if not manually reviewed, flag for review
            ...(existing.source !== "HOST_MANUAL" ? { needsManualReview: true } : {}),
          },
        });
        return;
      }

      await prisma.rsvp.create({
        data: {
          userId: data.userId,
          eventId: data.eventId,
          guestId: data.guestId,
          latestCallAttemptId: data.callAttemptId,
          status: "PENDING",
          source: "SYSTEM_DEFAULT",
          needsManualReview: true,
        },
      });
    },

    async updateCallJob(callJobId, data) {
      await prisma.callJob.update({
        where: { id: callJobId },
        data: {
          status: data.status,
          attemptCount: data.attemptCount,
          ...(data.lastErrorCode !== undefined ? { lastErrorCode: data.lastErrorCode } : {}),
          ...(data.lastErrorMessage !== undefined
            ? { lastErrorMessage: data.lastErrorMessage }
            : {}),
          ...(data.completedAt !== undefined ? { completedAt: data.completedAt } : {}),
        },
      });
    },

    async listCallJobs(userId, query) {
      const where: Prisma.CallJobWhereInput = {
        userId,
        ...(query.campaignId ? { campaignId: query.campaignId } : {}),
        ...(query.eventId ? { eventId: query.eventId } : {}),
        ...(query.status ? { status: query.status } : {}),
      };

      const skip = (query.page - 1) * query.limit;
      const [items, total] = await Promise.all([
        prisma.callJob.findMany({
          where,
          orderBy: { createdAt: "desc" },
          skip,
          take: query.limit,
          include: callJobListInclude,
        }),
        prisma.callJob.count({ where }),
      ]);

      return { items, total };
    },

    async findCallJobById(callId) {
      return prisma.callJob.findUnique({
        where: { id: callId },
        include: {
          ...callJobListInclude,
          attempts: {
            orderBy: { attemptNo: "asc" },
            select: {
              id: true,
              attemptNo: true,
              idempotencyKey: true,
              provider: true,
              providerCallSid: true,
              status: true,
              durationSeconds: true,
              startedAt: true,
              endedAt: true,
              errorCode: true,
              errorMessage: true,
              createdAt: true,
              transcript: {
                select: {
                  id: true,
                  provider: true,
                  rawText: true,
                  detectedLanguage: true,
                  extractedRsvpStatus: true,
                  confidence: true,
                  createdAt: true,
                },
              },
            },
          },
        },
      });
    },
  };
}
