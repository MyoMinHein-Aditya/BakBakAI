import type { Campaign, CampaignStatus, Prisma, PrismaClient } from "@prisma/client";
import type {
  CampaignEventRef,
  CampaignRecord,
  CampaignRepository,
  CampaignVoiceRef,
  CancelCampaignResult,
  ListCampaignsQuery,
} from "@/modules/campaigns/campaigns.types";

function toCampaignRecord(campaign: Campaign): CampaignRecord {
  return {
    id: campaign.id,
    userId: campaign.userId,
    eventId: campaign.eventId,
    voiceProfileId: campaign.voiceProfileId,
    name: campaign.name,
    scriptTemplate: campaign.scriptTemplate,
    status: campaign.status,
    scheduledAt: campaign.scheduledAt,
    startedAt: campaign.startedAt,
    completedAt: campaign.completedAt,
    maxAttempts: campaign.maxAttempts,
    createdAt: campaign.createdAt,
    updatedAt: campaign.updatedAt,
  };
}

/**
 * Prisma-backed repository for Campaign CRUD and lifecycle operations.
 */
export class PrismaCampaignRepository implements CampaignRepository {
  private db: PrismaClient | undefined;

  constructor(db?: PrismaClient) {
    this.db = db;
  }

  private async getDb(): Promise<PrismaClient> {
    if (!this.db) {
      const { prisma } = await import("@/infrastructure/database/prisma");
      this.db = prisma;
    }
    return this.db;
  }

  public async findEventById(eventId: string): Promise<CampaignEventRef | null> {
    const db = await this.getDb();
    return db.event.findFirst({
      where: { id: eventId, deletedAt: null },
      select: {
        id: true,
        userId: true,
        status: true,
        deletedAt: true,
      },
    });
  }

  public async countEligibleGuests(eventId: string, userId: string): Promise<number> {
    const db = await this.getDb();
    return db.guest.count({
      where: {
        eventId,
        userId,
        isEligible: true,
        deletedAt: null,
      },
    });
  }

  public async findVoiceById(voiceId: string): Promise<CampaignVoiceRef | null> {
    const db = await this.getDb();
    return db.voiceProfile.findFirst({
      where: { id: voiceId, isActive: true },
      select: {
        id: true,
        userId: true,
        isPreset: true,
        isActive: true,
      },
    });
  }

  public async listByUser(
    userId: string,
    query: ListCampaignsQuery
  ): Promise<{ items: CampaignRecord[]; total: number }> {
    const db = await this.getDb();

    const where: Prisma.CampaignWhereInput = {
      userId,
      ...(query.eventId ? { eventId: query.eventId } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.search
        ? [{ name: { contains: query.search, mode: "insensitive" as const } }].reduce(
            (acc, item) => ({ ...acc, ...item }),
            {}
          )
        : {}),
    };

    const skip = (query.page - 1) * query.limit;
    const [rows, total] = await Promise.all([
      db.campaign.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip,
        take: query.limit,
      }),
      db.campaign.count({ where }),
    ]);

    return {
      items: rows.map(toCampaignRecord),
      total,
    };
  }

  public async findById(campaignId: string): Promise<CampaignRecord | null> {
    const db = await this.getDb();
    const campaign = await db.campaign.findUnique({
      where: { id: campaignId },
    });
    return campaign ? toCampaignRecord(campaign) : null;
  }

  public async create(
    userId: string,
    data: {
      eventId: string;
      voiceProfileId: string | null;
      name: string;
      scriptTemplate: string | null;
      status: CampaignStatus;
      scheduledAt: Date | null;
      maxAttempts: number;
    }
  ): Promise<CampaignRecord> {
    const db = await this.getDb();
    const campaign = await db.campaign.create({
      data: {
        userId,
        eventId: data.eventId,
        voiceProfileId: data.voiceProfileId,
        name: data.name,
        scriptTemplate: data.scriptTemplate,
        status: data.status,
        scheduledAt: data.scheduledAt,
        maxAttempts: data.maxAttempts,
      },
    });
    return toCampaignRecord(campaign);
  }

  public async updateById(
    campaignId: string,
    data: {
      voiceProfileId?: string | null;
      name?: string;
      scriptTemplate?: string | null;
      scheduledAt?: Date | null;
      maxAttempts?: number;
    }
  ): Promise<CampaignRecord> {
    const db = await this.getDb();
    const campaign = await db.campaign.update({
      where: { id: campaignId },
      data: {
        ...(data.voiceProfileId !== undefined ? { voiceProfileId: data.voiceProfileId } : {}),
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.scriptTemplate !== undefined ? { scriptTemplate: data.scriptTemplate } : {}),
        ...(data.scheduledAt !== undefined ? { scheduledAt: data.scheduledAt } : {}),
        ...(data.maxAttempts !== undefined ? { maxAttempts: data.maxAttempts } : {}),
      },
    });
    return toCampaignRecord(campaign);
  }

  public async updateStatusById(
    campaignId: string,
    status: CampaignStatus
  ): Promise<CampaignRecord> {
    const db = await this.getDb();
    const campaign = await db.campaign.update({
      where: { id: campaignId },
      data: { status },
    });
    return toCampaignRecord(campaign);
  }

  public async cancelCampaignAndQueuedJobs(campaignId: string): Promise<CancelCampaignResult> {
    const db = await this.getDb();
    const now = new Date();

    const [updatedCampaign, cancelledJobs] = await db.$transaction([
      db.campaign.update({
        where: { id: campaignId },
        data: {
          status: "CANCELLED",
          completedAt: now,
        },
      }),
      db.callJob.updateMany({
        where: {
          campaignId,
          status: "QUEUED",
        },
        data: {
          status: "CANCELLED",
          completedAt: now,
        },
      }),
    ]);

    return {
      campaign: toCampaignRecord(updatedCampaign),
      cancelledJobsCount: cancelledJobs.count,
    };
  }
}

export const prismaCampaignRepository = new PrismaCampaignRepository();
