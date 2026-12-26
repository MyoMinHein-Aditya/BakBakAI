import {
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from "@/lib/errors";
import { sharedCallContextCache } from "@/modules/voice/context-cache";
import type { AuthActor } from "@/modules/auth";
import type {
  CreateEventInput,
  EventRecord,
  EventRepository,
  EventService,
  ListEventsFilter,
  PaginatedEvents,
  UpdateEventInput,
} from "@/modules/events/events.types";

function assertActorUserId(actor: AuthActor): string {
  if (!actor.userId || actor.userId.trim().length === 0) {
    throw new UnauthorizedError("Authenticated actor missing userId");
  }
  return actor.userId;
}

function assertEventOwnership(actor: AuthActor, event: EventRecord): void {
  if (event.userId !== actor.userId && actor.role !== "admin") {
    throw new ForbiddenError("You do not have permission to access this event");
  }
}

/**
 * Creates an `EventService` backed by an `EventRepository`, enforcing strict `actor.userId` ownership.
 */
export function createEventService(repository: EventRepository): EventService {
  return {
    async createEvent(actor: AuthActor, input: CreateEventInput): Promise<EventRecord> {
      const userId = assertActorUserId(actor);

      if (input.defaultVoiceProfileId) {
        const accessible = await repository.isVoiceProfileAccessible(
          userId,
          input.defaultVoiceProfileId
        );
        if (!accessible) {
          throw new ValidationError("Referenced voiceProfileId does not exist or is inaccessible", {
            defaultVoiceProfileId: input.defaultVoiceProfileId,
          });
        }
      }

      return repository.create(userId, input);
    },

    async listEvents(actor: AuthActor, filter: ListEventsFilter): Promise<PaginatedEvents> {
      const userId = assertActorUserId(actor);
      return repository.listByUser(userId, filter);
    },

    async getEventById(actor: AuthActor, eventId: string): Promise<EventRecord> {
      assertActorUserId(actor);
      const event = await repository.findByIdWithCounts(eventId);
      if (!event) {
        throw new NotFoundError("Event not found");
      }
      assertEventOwnership(actor, event);
      return event;
    },

    async updateEvent(
      actor: AuthActor,
      eventId: string,
      input: UpdateEventInput
    ): Promise<EventRecord> {
      const userId = assertActorUserId(actor);
      const existing = await repository.findById(eventId);
      if (!existing) {
        throw new NotFoundError("Event not found");
      }
      assertEventOwnership(actor, existing);

      const effectiveStartsAt = input.startsAt ?? existing.startsAt;
      const effectiveEndsAt = input.endsAt !== undefined ? input.endsAt : existing.endsAt;
      if (effectiveEndsAt && effectiveEndsAt.getTime() < effectiveStartsAt.getTime()) {
        throw new ValidationError("endsAt must be greater than or equal to startsAt", {
          startsAt: effectiveStartsAt,
          endsAt: effectiveEndsAt,
        });
      }

      if (input.defaultVoiceProfileId) {
        const accessible = await repository.isVoiceProfileAccessible(
          userId,
          input.defaultVoiceProfileId
        );
        if (!accessible) {
          throw new ValidationError("Referenced voiceProfileId does not exist or is inaccessible", {
            defaultVoiceProfileId: input.defaultVoiceProfileId,
          });
        }
      }

      const updated = await repository.updateById(eventId, input);
      await sharedCallContextCache.invalidateEvent(eventId).catch(() => false);
      return updated;
    },

    async deleteEvent(actor: AuthActor, eventId: string): Promise<EventRecord> {
      assertActorUserId(actor);
      const existing = await repository.findById(eventId);
      if (!existing) {
        throw new NotFoundError("Event not found");
      }
      assertEventOwnership(actor, existing);
      const deleted = await repository.softDeleteById(eventId);
      await sharedCallContextCache.invalidateEvent(eventId).catch(() => false);
      return deleted;
    },
  };
}
