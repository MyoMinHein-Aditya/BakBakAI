import type { Event, Prisma, PrismaClient } from "@prisma/client";
import type {
  CreateEventInput,
  EventCounts,
  EventRecord,
  EventRepository,
  ListEventsFilter,
  PaginatedEvents,
  UpdateEventInput,
} from "@/modules/events/events.types";

function toEventRecord(
  event: Event & { _count?: { guests: number; campaigns: number } }
): EventRecord {
  const counts: EventCounts | undefined = event._count
    ? {
        guests: event._count.guests,
        campaigns: event._count.campaigns,
      }
    : undefined;

  return {
    id: event.id,
    userId: event.userId,
    title: event.title,
    eventType: event.eventType,
    description: event.description,
    organizerName: event.organizerName,
    venue: event.venue,
    venueAddress: event.venueAddress,
    dressCode: event.dressCode,
    eventTheme: event.eventTheme,
    additionalEventDetails: event.additionalEventDetails,
    agentGender: event.agentGender,
    startsAt: event.startsAt,
    endsAt: event.endsAt,
    timezone: event.timezone,
    languageCode: event.languageCode,
    scriptTemplate: event.scriptTemplate,
    status: event.status,
    defaultVoiceProfileId: event.defaultVoiceProfileId,
    createdAt: event.createdAt,
    updatedAt: event.updatedAt,
    deletedAt: event.deletedAt,
    ...(counts ? { _count: counts } : {}),
  };
}

/**
 * Prisma-backed `EventRepository` enforcing soft-delete exclusion and actor-scoped queries.
 */
export class PrismaEventRepository implements EventRepository {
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

  public async create(userId: string, input: CreateEventInput): Promise<EventRecord> {
    const db = await this.getDb();
    const event = await db.event.create({
      data: {
        userId,
        title: input.title,
        eventType: input.eventType ?? null,
        description: input.description ?? null,
        venue: input.venue ?? null,
        venueAddress: input.venueAddress ?? null,
        startsAt: input.startsAt,
        endsAt: input.endsAt ?? null,
        timezone: input.timezone ?? "Asia/Kolkata",
        languageCode: input.languageCode ?? null,
        scriptTemplate: input.scriptTemplate ?? null,
        status: input.status ?? "DRAFT",
        defaultVoiceProfileId: input.defaultVoiceProfileId ?? null,
      },
    });
    return toEventRecord(event);
  }

  public async findById(eventId: string): Promise<EventRecord | null> {
    const db = await this.getDb();
    const event = await db.event.findFirst({
      where: {
        id: eventId,
        deletedAt: null,
      },
    });
    return event ? toEventRecord(event) : null;
  }

  public async findByIdWithCounts(eventId: string): Promise<EventRecord | null> {
    const db = await this.getDb();
    const event = await db.event.findFirst({
      where: {
        id: eventId,
        deletedAt: null,
      },
      include: {
        _count: {
          select: {
            guests: { where: { deletedAt: null } },
            campaigns: true,
          },
        },
      },
    });
    return event ? toEventRecord(event) : null;
  }

  public async listByUser(userId: string, filter: ListEventsFilter): Promise<PaginatedEvents> {
    const db = await this.getDb();
    const where: Prisma.EventWhereInput = {
      userId,
      deletedAt: null,
      ...(filter.status ? { status: filter.status } : {}),
      ...(filter.search
        ? {
            OR: [
              { title: { contains: filter.search, mode: "insensitive" } },
              { description: { contains: filter.search, mode: "insensitive" } },
              { venue: { contains: filter.search, mode: "insensitive" } },
            ],
          }
        : {}),
    };

    const skip = (filter.page - 1) * filter.limit;

    const [total, items] = await Promise.all([
      db.event.count({ where }),
      db.event.findMany({
        where,
        orderBy: [{ startsAt: "asc" }, { createdAt: "desc" }],
        skip,
        take: filter.limit,
      }),
    ]);

    return {
      items: items.map(toEventRecord),
      meta: {
        page: filter.page,
        limit: filter.limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / filter.limit),
      },
    };
  }

  public async updateById(eventId: string, input: UpdateEventInput): Promise<EventRecord> {
    const db = await this.getDb();
    const event = await db.event.update({
      where: { id: eventId },
      data: {
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.eventType !== undefined ? { eventType: input.eventType } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.venue !== undefined ? { venue: input.venue } : {}),
        ...(input.venueAddress !== undefined ? { venueAddress: input.venueAddress } : {}),
        ...(input.startsAt !== undefined ? { startsAt: input.startsAt } : {}),
        ...(input.endsAt !== undefined ? { endsAt: input.endsAt } : {}),
        ...(input.timezone !== undefined ? { timezone: input.timezone } : {}),
        ...(input.languageCode !== undefined ? { languageCode: input.languageCode } : {}),
        ...(input.scriptTemplate !== undefined ? { scriptTemplate: input.scriptTemplate } : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
        ...(input.defaultVoiceProfileId !== undefined
          ? { defaultVoiceProfileId: input.defaultVoiceProfileId }
          : {}),
      },
    });
    return toEventRecord(event);
  }

  public async softDeleteById(eventId: string): Promise<EventRecord> {
    const db = await this.getDb();
    const event = await db.event.update({
      where: { id: eventId },
      data: {
        deletedAt: new Date(),
        status: "ARCHIVED",
      },
    });
    return toEventRecord(event);
  }

  public async isVoiceProfileAccessible(
    userId: string,
    voiceProfileId: string
  ): Promise<boolean> {
    const db = await this.getDb();
    const profile = await db.voiceProfile.findFirst({
      where: {
        id: voiceProfileId,
        isActive: true,
        OR: [{ isPreset: true }, { userId }],
      },
      select: { id: true },
    });
    return Boolean(profile);
  }

  public async findAccessibleVoiceSpeaker(
    userId: string,
    voiceProfileId: string
  ): Promise<string | null> {
    const db = await this.getDb();
    const profile = await db.voiceProfile.findFirst({
      where: {
        id: voiceProfileId,
        isActive: true,
        OR: [{ isPreset: true }, { userId }],
      },
      select: { speakerId: true },
    });
    return profile?.speakerId ?? null;
  }
}

export const prismaEventRepository = new PrismaEventRepository();
