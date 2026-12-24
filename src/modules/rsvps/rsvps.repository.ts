import type { Prisma } from "@prisma/client";
import { prisma } from "@/infrastructure/database/prisma";
import type { ListRsvpsQuery, RsvpRecord } from "@/modules/rsvps/rsvps.types";
import type { RsvpStatus } from "@/shared/types/common";

export interface RsvpsRepository {
  listRsvps(
    userId: string,
    query: ListRsvpsQuery
  ): Promise<{ items: RsvpRecord[]; total: number }>;
  findRsvpById(rsvpId: string): Promise<RsvpRecord | null>;
  updateRsvpWithAudit(params: {
    rsvpId: string;
    actorUserId: string;
    previousStatus: RsvpStatus;
    newStatus: RsvpStatus;
    headcount: number | null | undefined;
    notes: string | null | undefined;
    respondedAt: Date;
    reviewedAt: Date;
  }): Promise<RsvpRecord>;
}

const rsvpSelect = {
  id: true,
  userId: true,
  eventId: true,
  guestId: true,
  latestCallAttemptId: true,
  status: true,
  source: true,
  needsManualReview: true,
  headcount: true,
  notes: true,
  respondedAt: true,
  reviewedByUserId: true,
  reviewedAt: true,
  createdAt: true,
  updatedAt: true,
  guest: {
    select: {
      id: true,
      name: true,
      phoneE164: true,
    },
  },
  event: {
    select: {
      id: true,
      title: true,
    },
  },
  latestCallAttempt: {
    select: {
      id: true,
      status: true,
      endedAt: true,
    },
  },
} satisfies Prisma.RsvpSelect;

export function createPrismaRsvpsRepository(): RsvpsRepository {
  return {
    async listRsvps(userId, query) {
      const where: Prisma.RsvpWhereInput = {
        userId,
        ...(query.eventId ? { eventId: query.eventId } : {}),
        ...(query.status ? { status: query.status } : {}),
        ...(query.needsManualReview !== undefined
          ? { needsManualReview: query.needsManualReview }
          : {}),
      };

      const skip = (query.page - 1) * query.limit;
      const [items, total] = await Promise.all([
        prisma.rsvp.findMany({
          where,
          orderBy: { updatedAt: "desc" },
          skip,
          take: query.limit,
          select: rsvpSelect,
        }),
        prisma.rsvp.count({ where }),
      ]);

      return { items, total };
    },

    async findRsvpById(rsvpId) {
      return prisma.rsvp.findUnique({
        where: { id: rsvpId },
        select: rsvpSelect,
      });
    },

    async updateRsvpWithAudit(params) {
      return prisma.$transaction(async (tx) => {
        const updated = await tx.rsvp.update({
          where: { id: params.rsvpId },
          data: {
            status: params.newStatus,
            source: "HOST_MANUAL",
            needsManualReview: false,
            reviewedByUserId: params.actorUserId,
            reviewedAt: params.reviewedAt,
            respondedAt: params.respondedAt,
            ...(params.headcount !== undefined ? { headcount: params.headcount } : {}),
            ...(params.notes !== undefined ? { notes: params.notes } : {}),
          },
          select: rsvpSelect,
        });

        await tx.auditLog.create({
          data: {
            userId: params.actorUserId,
            actorId: params.actorUserId,
            action: "RSVP_MANUAL_UPDATE",
            entityType: "Rsvp",
            entityId: params.rsvpId,
            metadata: {
              previousStatus: params.previousStatus,
              newStatus: params.newStatus,
              ...(params.headcount !== undefined ? { headcount: params.headcount } : {}),
              ...(params.notes !== undefined ? { notes: params.notes } : {}),
            } as Prisma.InputJsonValue,
          },
        });

        return updated;
      });
    },
  };
}
