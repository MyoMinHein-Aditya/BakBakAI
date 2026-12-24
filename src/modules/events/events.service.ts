import {
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from "@/shared/errors/errors";
import type { AuthActor } from "@/modules/auth";
import {
  contactNumberSchema,
  eventImageUrlSchema,
  isAssignedEventType,
  renderInvitationContent,
  validateEventSpecificData,
} from "@/modules/event-templates";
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

function validateAssignedTemplatePayload(fields: {
  eventType?: string | null;
  hostName?: string | null;
  venue?: string | null;
  venueAddress?: string | null;
  contactNumber?: string | null;
  eventImageUrl?: string | null;
  eventSpecificData?: Record<string, unknown> | null;
}): {
  validatedSpecificData?: Record<string, unknown>;
} {
  if (fields.eventSpecificData !== undefined && fields.eventSpecificData !== null) {
    if (!isAssignedEventType(fields.eventType)) {
      throw new ValidationError("Invalid or unsupported eventType for template creation", {
        fieldErrors: {
          eventType: [
            "eventType must be one of: birthday_party, wedding_ceremony, engagement_ceremony, wedding_anniversary, baby_shower",
          ],
        },
      });
    }
  }

  if (!isAssignedEventType(fields.eventType)) {
    return {};
  }

  const fieldErrors: Record<string, string[]> = {};
  if (!fields.hostName || fields.hostName.trim().length === 0) {
    fieldErrors.hostName = ["Host Name is required"];
  }
  if (!fields.venue || fields.venue.trim().length === 0) {
    fieldErrors.venue = ["Venue Name is required"];
  }
  if (!fields.venueAddress || fields.venueAddress.trim().length === 0) {
    fieldErrors.venueAddress = ["Complete Venue Address is required"];
  }
  if (!fields.contactNumber || fields.contactNumber.trim().length === 0) {
    fieldErrors.contactNumber = ["Contact Number is required"];
  } else {
    const phoneCheck = contactNumberSchema.safeParse(fields.contactNumber);
    if (!phoneCheck.success) {
      fieldErrors.contactNumber = phoneCheck.error.issues.map((i) => i.message);
    }
  }
  if (fields.eventImageUrl !== undefined && fields.eventImageUrl !== null && fields.eventImageUrl.trim() !== "") {
    const imgCheck = eventImageUrlSchema.safeParse(fields.eventImageUrl);
    if (!imgCheck.success) {
      fieldErrors.eventImageUrl = imgCheck.error.issues.map((i) => i.message);
    }
  }

  if (Object.keys(fieldErrors).length > 0) {
    throw new ValidationError("Missing or invalid required event fields", { fieldErrors });
  }

  const validatedSpecificData = validateEventSpecificData(
    fields.eventType,
    fields.eventSpecificData
  ) as unknown as Record<string, unknown>;

  return { validatedSpecificData };
}

function formatTimeForPreview(date: Date, timezone = "Asia/Kolkata"): string {
  try {
    return new Intl.DateTimeFormat("en-IN", {
      timeZone: timezone || "Asia/Kolkata",
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    }).format(date);
  } catch {
    return "";
  }
}

/**
 * Creates an `EventService` backed by an `EventRepository`, enforcing strict `actor.userId` ownership.
 */
export function createEventService(repository: EventRepository): EventService {
  return {
    async createEvent(actor: AuthActor, input: CreateEventInput): Promise<EventRecord> {
      const userId = assertActorUserId(actor);

      let payload: CreateEventInput = input;
      if (isAssignedEventType(input.eventType) || input.eventSpecificData !== undefined) {
        const { validatedSpecificData } = validateAssignedTemplatePayload({
          eventType: input.eventType,
          hostName: input.hostName,
          venue: input.venue,
          venueAddress: input.venueAddress,
          contactNumber: input.contactNumber,
          eventImageUrl: input.eventImageUrl,
          eventSpecificData: input.eventSpecificData,
        });

        if (isAssignedEventType(input.eventType)) {
          const rendered = renderInvitationContent({
            eventType: input.eventType,
            eventName: input.title,
            hostName: input.hostName ?? "",
            venueName: input.venue ?? "",
            venueAddress: input.venueAddress ?? "",
            eventDate: input.startsAt.toISOString(),
            eventTime: formatTimeForPreview(input.startsAt, input.timezone),
            description: input.description,
            eventSpecificData: validatedSpecificData,
          });
          payload = {
            ...input,
            eventSpecificData: validatedSpecificData ?? input.eventSpecificData,
            scriptTemplate: input.scriptTemplate ?? rendered.editableVoiceScript,
            whatsappTemplate: input.whatsappTemplate ?? rendered.whatsappInvitation,
          };
        }
      }

      if (payload.defaultVoiceProfileId) {
        const accessible = await repository.isVoiceProfileAccessible(
          userId,
          payload.defaultVoiceProfileId
        );
        if (!accessible) {
          throw new ValidationError("Referenced voiceProfileId does not exist or is inaccessible", {
            defaultVoiceProfileId: payload.defaultVoiceProfileId,
          });
        }
      }

      return repository.create(userId, payload);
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

      let updatePayload: UpdateEventInput = input;
      const effectiveEventType =
        input.eventType !== undefined ? input.eventType : existing.eventType;
      const shouldValidateTemplate =
        isAssignedEventType(effectiveEventType) &&
        (input.eventType !== undefined ||
          input.eventSpecificData !== undefined ||
          input.hostName !== undefined ||
          input.venue !== undefined ||
          input.venueAddress !== undefined ||
          input.contactNumber !== undefined);

      if (input.eventSpecificData !== undefined && !isAssignedEventType(effectiveEventType)) {
        throw new ValidationError("Invalid or unsupported eventType for eventSpecificData");
      }

      if (shouldValidateTemplate && isAssignedEventType(effectiveEventType)) {
        const effectiveHost = input.hostName !== undefined ? input.hostName : existing.hostName;
        const effectiveVenue = input.venue !== undefined ? input.venue : existing.venue;
        const effectiveAddress =
          input.venueAddress !== undefined ? input.venueAddress : existing.venueAddress;
        const effectiveContact =
          input.contactNumber !== undefined ? input.contactNumber : existing.contactNumber;
        const effectiveImage =
          input.eventImageUrl !== undefined ? input.eventImageUrl : existing.eventImageUrl;
        const effectiveSpecific =
          input.eventSpecificData !== undefined
            ? input.eventSpecificData
            : existing.eventSpecificData;

        const { validatedSpecificData } = validateAssignedTemplatePayload({
          eventType: effectiveEventType,
          hostName: effectiveHost,
          venue: effectiveVenue,
          venueAddress: effectiveAddress,
          contactNumber: effectiveContact,
          eventImageUrl: effectiveImage,
          eventSpecificData: effectiveSpecific,
        });

        updatePayload = {
          ...input,
          ...(validatedSpecificData ? { eventSpecificData: validatedSpecificData } : {}),
        };
      }

      if (updatePayload.defaultVoiceProfileId) {
        const accessible = await repository.isVoiceProfileAccessible(
          userId,
          updatePayload.defaultVoiceProfileId
        );
        if (!accessible) {
          throw new ValidationError("Referenced voiceProfileId does not exist or is inaccessible", {
            defaultVoiceProfileId: updatePayload.defaultVoiceProfileId,
          });
        }
      }

      return repository.updateById(eventId, updatePayload);
    },

    async deleteEvent(actor: AuthActor, eventId: string): Promise<EventRecord> {
      assertActorUserId(actor);
      const existing = await repository.findById(eventId);
      if (!existing) {
        throw new NotFoundError("Event not found");
      }
      assertEventOwnership(actor, existing);
      return repository.softDeleteById(eventId);
    },
  };
}
