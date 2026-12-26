import { prisma } from "@/lib/prisma";
import type { AuthActor } from "@/modules/auth";
import type { DashboardSummary } from "@/modules/reports/reports.types";

export interface ReportsRepository {
  getDashboardSummary(userId: string): Promise<DashboardSummary>;
}

export function createPrismaReportsRepository(): ReportsRepository {
  return {
    async getDashboardSummary(userId: string): Promise<DashboardSummary> {
      const [
        totalEvents,
        totalGuests,
        totalCampaigns,
        totalCalls,
        completedCalls,
        failedCalls,
        confirmedRsvps,
        declinedRsvps,
        pendingRsvps,
      ] = await Promise.all([
        prisma.event.count({ where: { userId, deletedAt: null } }),
        prisma.guest.count({ where: { userId, deletedAt: null, event: { deletedAt: null } } }),
        prisma.campaign.count({ where: { userId, event: { deletedAt: null } } }),
        prisma.callJob.count({ where: { userId, event: { deletedAt: null } } }),
        prisma.callJob.count({ where: { userId, status: "COMPLETED", event: { deletedAt: null } } }),
        prisma.callJob.count({
          where: { userId, status: { in: ["FAILED", "BUSY", "NO_ANSWER"] }, event: { deletedAt: null } },
        }),
        prisma.rsvp.count({ where: { userId, status: "CONFIRMED", event: { deletedAt: null } } }),
        prisma.rsvp.count({ where: { userId, status: "DECLINED", event: { deletedAt: null } } }),
        prisma.rsvp.count({ where: { userId, status: "PENDING", event: { deletedAt: null } } }),
      ]);

      return {
        totalEvents,
        totalGuests,
        totalCampaigns,
        totalCalls,
        completedCalls,
        failedCalls,
        confirmedRsvps,
        declinedRsvps,
        pendingRsvps,
      };
    },
  };
}

export interface ReportsService {
  getDashboardSummary(actor: AuthActor): Promise<DashboardSummary>;
}

export function createReportsService(
  repository: ReportsRepository = createPrismaReportsRepository()
): ReportsService {
  return {
    async getDashboardSummary(actor) {
      return repository.getDashboardSummary(actor.userId);
    },
  };
}
