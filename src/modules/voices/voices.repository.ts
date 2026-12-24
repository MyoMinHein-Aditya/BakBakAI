import type { Prisma, PrismaClient, VoiceProfile } from "@prisma/client";
import type {
  ListVoiceProfilesQuery,
  VoiceProfileRecord,
  VoiceProfileRepository,
} from "@/modules/voices/voices.types";

function toVoiceProfileRecord(voice: VoiceProfile): VoiceProfileRecord {
  return {
    id: voice.id,
    userId: voice.userId,
    type: voice.isPreset || voice.userId === null ? "SYSTEM" : "CUSTOM",
    name: voice.name,
    provider: voice.provider,
    speakerId: voice.speakerId,
    languageCode: voice.languageCode,
    gender: voice.gender,
    sampleAudioKey: voice.sampleAudioKey,
    isPreset: voice.isPreset,
    isActive: voice.isActive,
    createdAt: voice.createdAt,
    updatedAt: voice.updatedAt,
  };
}

/**
 * Prisma-backed repository for VoiceProfile catalog and custom user voices.
 */
export class PrismaVoiceProfileRepository implements VoiceProfileRepository {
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

  public async listAccessible(
    actorUserId: string,
    query: ListVoiceProfilesQuery
  ): Promise<{ items: VoiceProfileRecord[]; total: number }> {
    const db = await this.getDb();

    const scopeFilter: Prisma.VoiceProfileWhereInput =
      query.type === "SYSTEM"
        ? { OR: [{ isPreset: true }, { userId: null }] }
        : query.type === "CUSTOM" || query.type === "CLONED"
          ? { isPreset: false, userId: actorUserId }
          : { OR: [{ isPreset: true }, { userId: null }, { userId: actorUserId }] };

    const where: Prisma.VoiceProfileWhereInput = {
      isActive: true,
      AND: [
        scopeFilter,
        ...(query.languageCode ? [{ languageCode: query.languageCode }] : []),
        ...(query.search
          ? [{ name: { contains: query.search, mode: "insensitive" as const } }]
          : []),
      ],
    };

    const skip = (query.page - 1) * query.limit;
    const [rows, total] = await Promise.all([
      db.voiceProfile.findMany({
        where,
        orderBy: [{ isPreset: "desc" }, { createdAt: "desc" }],
        skip,
        take: query.limit,
      }),
      db.voiceProfile.count({ where }),
    ]);

    return {
      items: rows.map(toVoiceProfileRecord),
      total,
    };
  }

  public async findById(voiceId: string): Promise<VoiceProfileRecord | null> {
    const db = await this.getDb();
    const voice = await db.voiceProfile.findFirst({
      where: {
        id: voiceId,
        isActive: true,
      },
    });
    return voice ? toVoiceProfileRecord(voice) : null;
  }

  public async create(
    userId: string,
    data: {
      name: string;
      provider: string;
      speakerId: string;
      languageCode: string;
      gender: string | null;
      sampleAudioKey: string | null;
    }
  ): Promise<VoiceProfileRecord> {
    const db = await this.getDb();
    const voice = await db.voiceProfile.create({
      data: {
        userId,
        name: data.name,
        provider: data.provider,
        speakerId: data.speakerId,
        languageCode: data.languageCode,
        gender: data.gender,
        sampleAudioKey: data.sampleAudioKey,
        isPreset: false,
        isActive: true,
      },
    });
    return toVoiceProfileRecord(voice);
  }

  public async updateById(
    voiceId: string,
    data: {
      name?: string;
      provider?: string;
      speakerId?: string;
      languageCode?: string;
      gender?: string | null;
      sampleAudioKey?: string | null;
      isActive?: boolean;
    }
  ): Promise<VoiceProfileRecord> {
    const db = await this.getDb();
    const voice = await db.voiceProfile.update({
      where: { id: voiceId },
      data: {
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.provider !== undefined ? { provider: data.provider } : {}),
        ...(data.speakerId !== undefined ? { speakerId: data.speakerId } : {}),
        ...(data.languageCode !== undefined ? { languageCode: data.languageCode } : {}),
        ...(data.gender !== undefined ? { gender: data.gender } : {}),
        ...(data.sampleAudioKey !== undefined ? { sampleAudioKey: data.sampleAudioKey } : {}),
        ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
      },
    });
    return toVoiceProfileRecord(voice);
  }

  public async softDeleteById(voiceId: string): Promise<void> {
    const db = await this.getDb();
    await db.voiceProfile.update({
      where: { id: voiceId },
      data: { isActive: false },
    });
  }
}

export const prismaVoiceProfileRepository = new PrismaVoiceProfileRepository();
