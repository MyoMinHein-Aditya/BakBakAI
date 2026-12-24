import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
} from "@/shared/errors/errors";
import type { AuthActor } from "@/modules/auth";
import { parseContactsCsv, type CsvImportRowError } from "@/modules/guests/csv-import";
import type {
  CreateGuestInput,
  GuestRecord,
  GuestRepository,
  GuestService,
  ImportContactsInput,
  ImportContactsResult,
  ListGuestsFilter,
  PaginatedGuests,
  UpdateGuestInput,
} from "@/modules/guests/guests.types";

function assertActorUserId(actor: AuthActor): string {
  if (!actor.userId || actor.userId.trim().length === 0) {
    throw new UnauthorizedError("Authenticated actor missing userId");
  }
  return actor.userId;
}

function assertGuestOwnership(actor: AuthActor, guest: GuestRecord): void {
  if (guest.userId !== actor.userId && actor.role !== "admin") {
    throw new ForbiddenError("You do not have permission to access this contact");
  }
}

async function assertEventAccess(
  repository: GuestRepository,
  actor: AuthActor,
  eventId: string
): Promise<void> {
  const event = await repository.findEventOwnership(eventId);
  if (!event) {
    throw new NotFoundError("Event not found");
  }
  if (event.userId !== actor.userId && actor.role !== "admin") {
    throw new ForbiddenError("You do not have permission to access this event");
  }
}

/**
 * Creates a `GuestService` backed by a `GuestRepository`, enforcing strict `actor.userId` ownership.
 */
export function createGuestService(repository: GuestRepository): GuestService {
  return {
    async createGuest(actor: AuthActor, input: CreateGuestInput): Promise<GuestRecord> {
      const userId = assertActorUserId(actor);
      await assertEventAccess(repository, actor, input.eventId);

      const existing = await repository.findByEventAndPhone(
        input.eventId,
        input.phoneE164,
        true
      );
      if (existing) {
        if (existing.deletedAt === null) {
          throw new ConflictError("A contact with this phone number already exists for this event", {
            eventId: input.eventId,
            phoneE164: input.phoneE164,
          });
        }
        return repository.restoreAndUpdate(existing.id, input);
      }

      return repository.create(userId, input);
    },

    async listGuests(actor: AuthActor, filter: ListGuestsFilter): Promise<PaginatedGuests> {
      const userId = assertActorUserId(actor);
      if (filter.eventId) {
        await assertEventAccess(repository, actor, filter.eventId);
      }
      return repository.listByUser(userId, filter);
    },

    async getGuestById(actor: AuthActor, guestId: string): Promise<GuestRecord> {
      assertActorUserId(actor);
      const guest = await repository.findById(guestId);
      if (!guest) {
        throw new NotFoundError("Contact not found");
      }
      assertGuestOwnership(actor, guest);
      return guest;
    },

    async updateGuest(
      actor: AuthActor,
      guestId: string,
      input: UpdateGuestInput
    ): Promise<GuestRecord> {
      assertActorUserId(actor);
      const existing = await repository.findById(guestId);
      if (!existing) {
        throw new NotFoundError("Contact not found");
      }
      assertGuestOwnership(actor, existing);

      if (input.phoneE164 && input.phoneE164 !== existing.phoneE164) {
        const duplicate = await repository.findByEventAndPhone(
          existing.eventId,
          input.phoneE164,
          false
        );
        if (duplicate && duplicate.id !== existing.id) {
          throw new ConflictError("A contact with this phone number already exists for this event", {
            eventId: existing.eventId,
            phoneE164: input.phoneE164,
          });
        }
      }

      return repository.updateById(guestId, input);
    },

    async deleteGuest(actor: AuthActor, guestId: string): Promise<GuestRecord> {
      assertActorUserId(actor);
      const existing = await repository.findById(guestId);
      if (!existing) {
        throw new NotFoundError("Contact not found");
      }
      assertGuestOwnership(actor, existing);
      return repository.softDeleteById(guestId);
    },

    async importContactsCsv(
      actor: AuthActor,
      input: ImportContactsInput
    ): Promise<ImportContactsResult> {
      const userId = assertActorUserId(actor);
      await assertEventAccess(repository, actor, input.eventId);

      const parsed = parseContactsCsv(input.csvText);
      const existingPhones = await repository.findExistingPhonesInEvent(
        input.eventId,
        parsed.validRows.map((row) => row.phoneE164)
      );

      const duplicates: CsvImportRowError[] = [...parsed.intraCsvDuplicates];
      const toInsert: CreateGuestInput[] = [];

      for (const row of parsed.validRows) {
        if (existingPhones.has(row.phoneE164)) {
          duplicates.push({
            row: row.row,
            phone: row.phoneE164,
            reason: "Contact with this phone number already exists in the event",
          });
          continue;
        }

        toInsert.push({
          eventId: input.eventId,
          name: row.name,
          phoneE164: row.phoneE164,
          ...(row.preferredLanguage ? { preferredLanguage: row.preferredLanguage } : {}),
          ...(row.metadata ? { metadata: row.metadata as CreateGuestInput["metadata"] } : {}),
        });
      }

      const importedCount = await repository.createMany(userId, input.eventId, toInsert);

      return {
        importedCount,
        duplicateCount: duplicates.length,
        errorCount: parsed.errors.length,
        errors: parsed.errors,
        duplicates,
      };
    },
  };
}
