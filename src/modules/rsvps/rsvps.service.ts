import { ForbiddenError, NotFoundError } from "@/shared/errors/errors";
import type { AuthActor } from "@/modules/auth";
import {
  createPrismaRsvpsRepository,
  type RsvpsRepository,
} from "@/modules/rsvps/rsvps.repository";
import type {
  ListRsvpsQuery,
  RsvpPaginationMeta,
  RsvpRecord,
  UpdateRsvpInput,
} from "@/modules/rsvps/rsvps.types";

export interface RsvpsService {
  listRsvps(
    actor: AuthActor,
    query: ListRsvpsQuery
  ): Promise<{ items: RsvpRecord[]; meta: RsvpPaginationMeta }>;
  updateRsvp(
    actor: AuthActor,
    rsvpId: string,
    input: UpdateRsvpInput
  ): Promise<RsvpRecord>;
}

export function createRsvpsService(
  repository: RsvpsRepository = createPrismaRsvpsRepository()
): RsvpsService {
  return {
    async listRsvps(actor, query) {
      const { items, total } = await repository.listRsvps(actor.userId, query);
      return {
        items,
        meta: {
          page: query.page,
          limit: query.limit,
          total,
          totalPages: total === 0 ? 0 : Math.ceil(total / query.limit),
        },
      };
    },

    async updateRsvp(actor, rsvpId, input) {
      const existing = await repository.findRsvpById(rsvpId);
      if (!existing) {
        throw new NotFoundError("RSVP not found");
      }
      if (existing.userId !== actor.userId) {
        throw new ForbiddenError("You do not have permission to update this RSVP");
      }

      const now = new Date();
      const headcount = input.partySize !== undefined ? input.partySize : input.headcount;

      return repository.updateRsvpWithAudit({
        rsvpId,
        actorUserId: actor.userId,
        previousStatus: existing.status,
        newStatus: input.status,
        headcount,
        notes: input.notes,
        respondedAt: existing.respondedAt ?? now,
        reviewedAt: now,
      });
    },
  };
}
