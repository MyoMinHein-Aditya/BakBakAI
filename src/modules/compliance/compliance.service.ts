import { prisma } from "@/infrastructure/database/prisma";

export interface OptOutRecord {
  phoneE164: string;
  scope: "GLOBAL" | "HOST";
  userId: string | null;
}

export interface ComplianceRepository {
  findActiveOptOuts(userId: string, phonesE164: string[]): Promise<OptOutRecord[]>;
}

export function createPrismaComplianceRepository(): ComplianceRepository {
  return {
    async findActiveOptOuts(userId: string, phonesE164: string[]): Promise<OptOutRecord[]> {
      if (phonesE164.length === 0) {
        return [];
      }

      const rows = await prisma.optOut.findMany({
        where: {
          phoneE164: { in: phonesE164 },
          OR: [{ scope: "GLOBAL" }, { scope: "HOST", userId }],
        },
        select: {
          phoneE164: true,
          scope: true,
          userId: true,
        },
      });

      return rows;
    },
  };
}

export interface ComplianceService {
  findOptedOutPhones(userId: string, phonesE164: string[]): Promise<Set<string>>;
  filterOutOptedOut<T extends { phoneE164: string }>(
    userId: string,
    guests: T[]
  ): Promise<T[]>;
}

/**
 * Compliance service enforcing pre-dial opt-out suppression.
 * Fails closed if opt-out records cannot be evaluated.
 */
export function createComplianceService(
  repository: ComplianceRepository = createPrismaComplianceRepository()
): ComplianceService {
  return {
    async findOptedOutPhones(userId: string, phonesE164: string[]): Promise<Set<string>> {
      if (!userId || userId.trim().length === 0) {
        throw new Error("Compliance check requires a valid userId");
      }

      const uniquePhones = Array.from(new Set(phonesE164.filter((p) => p.trim().length > 0)));
      if (uniquePhones.length === 0) {
        return new Set();
      }

      const records = await repository.findActiveOptOuts(userId, uniquePhones);
      if (!Array.isArray(records)) {
        throw new Error("Invalid compliance opt-out response");
      }

      const blocked = new Set<string>();
      for (const record of records) {
        if (
          record &&
          typeof record.phoneE164 === "string" &&
          (record.scope === "GLOBAL" || (record.scope === "HOST" && record.userId === userId))
        ) {
          blocked.add(record.phoneE164);
        }
      }

      return blocked;
    },

    async filterOutOptedOut<T extends { phoneE164: string }>(
      userId: string,
      guests: T[]
    ): Promise<T[]> {
      if (guests.length === 0) {
        return [];
      }
      const blockedPhones = await this.findOptedOutPhones(
        userId,
        guests.map((g) => g.phoneE164)
      );
      return guests.filter((g) => !blockedPhones.has(g.phoneE164));
    },
  };
}
