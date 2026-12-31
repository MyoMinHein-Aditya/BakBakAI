import { Prisma, type Guest, type PrismaClient } from "@prisma/client";
import type {
  CreateGuestInput,
  EventOwnershipRecord,
  GuestRecord,
  GuestRepository,
  ListGuestsFilter,
  PaginatedGuests,
  UpdateGuestInput,
} from "@/modules/guests/guests.types";

function toGuestRecord(guest: Guest): GuestRecord {
  return {
    id: guest.id,
    userId: guest.userId,
    eventId: guest.eventId,
    name: guest.name,
    phoneE164: guest.phoneE164,
    preferredLanguage: guest.preferredLanguage,
    isEligible: guest.isEligible,
    metadata: guest.metadata,
    createdAt: guest.createdAt,
    updatedAt: guest.updatedAt,
    deletedAt: guest.deletedAt,
  };
}

function toPrismaJson(
  value: Prisma.InputJsonValue | null | undefined
): Prisma.InputJsonValue | Prisma.NullableJsonNullValueInput | undefined {
  if (value === undefined) return undefined;
  if (value === null) return Prisma.JsonNull;
  return value;
}

/**
 * Prisma-backed `GuestRepository` enforcing soft-delete exclusion and actor-scoped queries.
 */
export class PrismaGuestRepository implements GuestRepository {
  private db: PrismaClient | undefined;

  constructor(db?: PrismaClient) {
    this.db = db;
  }

  private async getDb(): Promise<PrismaClient> {
    if (!this.db) {
      const { prisma } = await import("@/lib/prisma");
      this.db = prisma;
    }
    return this.db;
  }

  public async findEventOwnership(eventId: string): Promise<EventOwnershipRecord | null> {
    const db = await this.getDb();
    const event = await db.event.findFirst({
      where: {
        id: eventId,
        deletedAt: null,
      },
      select: {
        id: true,
        userId: true,
      },
    });
    return event;
  }

  public async findById(guestId: string): Promise<GuestRecord | null> {
    const db = await this.getDb();
    const guest = await db.guest.findFirst({
      where: {
        id: guestId,
        deletedAt: null,
      },
    });
    return guest ? toGuestRecord(guest) : null;
  }

  public async findByEventAndPhone(
    eventId: string,
    phoneE164: string,
    includeDeleted = false
  ): Promise<GuestRecord | null> {
    const db = await this.getDb();
    const guest = await db.guest.findFirst({
      where: {
        eventId,
        phoneE164,
        ...(includeDeleted ? {} : { deletedAt: null }),
      },
    });
    return guest ? toGuestRecord(guest) : null;
  }

  public async findExistingPhonesInEvent(
    eventId: string,
    phonesE164: string[]
  ): Promise<Set<string>> {
    if (phonesE164.length === 0) {
      return new Set();
    }
    const db = await this.getDb();
    const existing = await db.guest.findMany({
      where: {
        eventId,
        deletedAt: null,
        phoneE164: { in: phonesE164 },
      },
      select: { phoneE164: true },
    });
    return new Set(existing.map((g) => g.phoneE164));
  }

  public async create(userId: string, input: CreateGuestInput): Promise<GuestRecord> {
    const db = await this.getDb();
    const guest = await db.guest.create({
      data: {
        userId,
        eventId: input.eventId,
        name: input.name ?? null,
        phoneE164: input.phoneE164,
        preferredLanguage: input.preferredLanguage ?? null,
        isEligible: input.isEligible ?? true,
        metadata: toPrismaJson(input.metadata) ?? Prisma.JsonNull,
      },
    });
    return toGuestRecord(guest);
  }

  public async restoreAndUpdate(guestId: string, input: CreateGuestInput): Promise<GuestRecord> {
    const db = await this.getDb();
    const guest = await db.guest.update({
      where: { id: guestId },
      data: {
        deletedAt: null,
        name: input.name ?? null,
        preferredLanguage: input.preferredLanguage ?? null,
        isEligible: input.isEligible ?? true,
        ...(input.metadata !== undefined ? { metadata: toPrismaJson(input.metadata) } : {}),
      },
    });
    return toGuestRecord(guest);
  }

  public async createMany(
    userId: string,
    eventId: string,
    rows: CreateGuestInput[]
  ): Promise<number> {
    if (rows.length === 0) {
      return 0;
    }
    const db = await this.getDb();
    const phones = rows.map((r) => r.phoneE164);
    const softDeleted = await db.guest.findMany({
      where: {
        eventId,
        deletedAt: { not: null },
        phoneE164: { in: phones },
      },
      select: { id: true, phoneE164: true },
    });
    const softDeletedByPhone = new Map(softDeleted.map((g) => [g.phoneE164, g.id]));

    let restoredCount = 0;
    const toCreate: CreateGuestInput[] = [];
    for (const row of rows) {
      const deletedId = softDeletedByPhone.get(row.phoneE164);
      if (deletedId) {
        await db.guest.update({
          where: { id: deletedId },
          data: {
            deletedAt: null,
            name: row.name ?? null,
            preferredLanguage: row.preferredLanguage ?? null,
            isEligible: row.isEligible ?? true,
            ...(row.metadata !== undefined ? { metadata: toPrismaJson(row.metadata) } : {}),
          },
        });
        restoredCount += 1;
      } else {
        toCreate.push(row);
      }
    }

    if (toCreate.length === 0) {
      return restoredCount;
    }

    const result = await db.guest.createMany({
      data: toCreate.map((row) => ({
        userId,
        eventId,
        name: row.name ?? null,
        phoneE164: row.phoneE164,
        preferredLanguage: row.preferredLanguage ?? null,
        isEligible: row.isEligible ?? true,
        metadata: toPrismaJson(row.metadata) ?? Prisma.JsonNull,
      })),
      skipDuplicates: true,
    });
    return restoredCount + result.count;
  }

  public async listByUser(userId: string, filter: ListGuestsFilter): Promise<PaginatedGuests> {
    const db = await this.getDb();
    const where: Prisma.GuestWhereInput = {
      userId,
      deletedAt: null,
      ...(filter.eventId ? { eventId: filter.eventId } : {}),
      ...(filter.isEligible !== undefined ? { isEligible: filter.isEligible } : {}),
      ...(filter.search
        ? {
            OR: [
              { name: { contains: filter.search, mode: "insensitive" } },
              { phoneE164: { contains: filter.search } },
            ],
          }
        : {}),
    };

    const skip = (filter.page - 1) * filter.limit;

    const [total, items] = await Promise.all([
      db.guest.count({ where }),
      db.guest.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip,
        take: filter.limit,
      }),
    ]);

    return {
      items: items.map(toGuestRecord),
      meta: {
        page: filter.page,
        limit: filter.limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / filter.limit),
      },
    };
  }

  public async updateById(guestId: string, input: UpdateGuestInput): Promise<GuestRecord> {
    const db = await this.getDb();
    const guest = await db.guest.update({
      where: { id: guestId },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.phoneE164 !== undefined ? { phoneE164: input.phoneE164 } : {}),
        ...(input.preferredLanguage !== undefined
          ? { preferredLanguage: input.preferredLanguage }
          : {}),
        ...(input.isEligible !== undefined ? { isEligible: input.isEligible } : {}),
        ...(input.metadata !== undefined ? { metadata: toPrismaJson(input.metadata) } : {}),
      },
    });
    return toGuestRecord(guest);
  }

  public async softDeleteById(guestId: string): Promise<GuestRecord> {
    const db = await this.getDb();
    const guest = await db.guest.update({
      where: { id: guestId },
      data: { deletedAt: new Date() },
    });
    return toGuestRecord(guest);
  }
}

export const prismaGuestRepository = new PrismaGuestRepository();
