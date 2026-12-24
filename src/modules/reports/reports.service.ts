import { cacheKeys, getCachedJson, setCachedJson } from "@/infrastructure/cache/cache";
import { prisma } from "@/infrastructure/database/prisma";
import type { AuthActor } from "@/modules/auth";
import type {
  DashboardOverview,
  DashboardOverviewEvent,
  DashboardSummary,
} from "@/modules/reports/reports.types";

const UNREACHABLE_CALL_STATUSES = ["FAILED", "BUSY", "NO_ANSWER"] as const;
const UNREACHABLE_CALL_STATUS_SET = new Set<string>(UNREACHABLE_CALL_STATUSES);

export interface RawOverviewEventRow {
  id: string;
  title: string;
  eventType: string | null;
  startsAt: Date;
  status: string;
  updatedAt: Date;
  agent: { status: string } | null;
  campaigns: Array<{ status: string }>;
  guests: Array<{
    id: string;
    rsvp: { status: string } | null;
    callJobs: Array<{ status: string }>;
  }>;
}

export function buildDashboardOverview(
  eventRows: RawOverviewEventRow[],
  completedCalls: number,
  failedCalls: number
): DashboardOverview {
  let totalGuests = 0;
  let attending = 0;
  let notAttending = 0;
  let unclear = 0;
  let unreachable = 0;

  const events: DashboardOverviewEvent[] = eventRows.map((event) => {
    const seenGuestIds = new Set<string>();
    let evtAttending = 0;
    let evtNotAttending = 0;
    let evtUnclear = 0;
    let evtUnreachable = 0;

    for (const guest of event.guests) {
      if (seenGuestIds.has(guest.id)) continue;
      seenGuestIds.add(guest.id);

      const rsvpStatus = guest.rsvp?.status ?? null;
      const latestCallStatus = guest.callJobs[0]?.status ?? null;

      if (rsvpStatus === "CONFIRMED") {
        evtAttending += 1;
      } else if (rsvpStatus === "DECLINED") {
        evtNotAttending += 1;
      } else if (rsvpStatus === "UNCLEAR") {
        evtUnclear += 1;
      } else if (latestCallStatus !== null && UNREACHABLE_CALL_STATUS_SET.has(latestCallStatus)) {
        evtUnreachable += 1;
      }
    }

    const evtTotalGuests = seenGuestIds.size;
    const evtPending = Math.max(
      0,
      evtTotalGuests - evtAttending - evtNotAttending - evtUnclear - evtUnreachable
    );

    totalGuests += evtTotalGuests;
    attending += evtAttending;
    notAttending += evtNotAttending;
    unclear += evtUnclear;
    unreachable += evtUnreachable;

    return {
      id: event.id,
      title: event.title,
      eventType: event.eventType,
      startsAt: event.startsAt.toISOString(),
      status: event.status,
      updatedAt: event.updatedAt.toISOString(),
      totalGuests: evtTotalGuests,
      attending: evtAttending,
      notAttending: evtNotAttending,
      pending: evtPending,
      unclear: evtUnclear,
      unreachable: evtUnreachable,
      campaignStatus: event.campaigns[0]?.status ?? null,
      agentStatus: event.agent?.status ?? "PENDING",
    };
  });

  const pending = Math.max(0, totalGuests - attending - notAttending - unclear - unreachable);

  return {
    totalEvents: eventRows.length,
    totalGuests,
    attending,
    notAttending,
    unclear,
    unreachable,
    pending,
    completedCalls,
    failedCalls,
    events,
  };
}

export interface ReportsRepository {
  getDashboardSummary(userId: string, eventId?: string): Promise<DashboardSummary>;
  getDashboardOverview?(userId: string): Promise<DashboardOverview>;
}

export function createPrismaReportsRepository(): ReportsRepository {
  return {
    async getDashboardSummary(userId: string, eventId?: string): Promise<DashboardSummary> {
      const eventScope = eventId ? { eventId } : {};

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
        prisma.event.count({
          where: { userId, deletedAt: null, ...(eventId ? { id: eventId } : {}) },
        }),
        prisma.guest.count({ where: { userId, deletedAt: null, ...eventScope } }),
        prisma.campaign.count({ where: { userId, ...eventScope } }),
        prisma.callJob.count({ where: { userId, ...eventScope } }),
        prisma.callJob.count({ where: { userId, status: "COMPLETED", ...eventScope } }),
        prisma.callJob.count({
          where: { userId, status: { in: ["FAILED", "BUSY", "NO_ANSWER"] }, ...eventScope },
        }),
        prisma.rsvp.count({ where: { userId, status: "CONFIRMED", ...eventScope } }),
        prisma.rsvp.count({ where: { userId, status: "DECLINED", ...eventScope } }),
        prisma.rsvp.count({ where: { userId, status: "PENDING", ...eventScope } }),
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

    async getDashboardOverview(userId: string): Promise<DashboardOverview> {
      const [eventRows, completedCalls, failedCalls] = await Promise.all([
        prisma.event.findMany({
          where: { userId, deletedAt: null },
          orderBy: { updatedAt: "desc" },
          select: {
            id: true,
            title: true,
            eventType: true,
            startsAt: true,
            status: true,
            updatedAt: true,
            agent: { select: { status: true } },
            campaigns: {
              where: { userId },
              orderBy: { updatedAt: "desc" },
              take: 1,
              select: { status: true },
            },
            guests: {
              where: { userId, deletedAt: null },
              select: {
                id: true,
                rsvp: { select: { status: true } },
                callJobs: {
                  where: { userId },
                  orderBy: { updatedAt: "desc" },
                  take: 1,
                  select: { status: true },
                },
              },
            },
          },
        }),
        prisma.callJob.count({
          where: {
            userId,
            status: "COMPLETED",
            event: { deletedAt: null },
          },
        }),
        prisma.callJob.count({
          where: {
            userId,
            status: { in: [...UNREACHABLE_CALL_STATUSES] },
            event: { deletedAt: null },
          },
        }),
      ]);

      return buildDashboardOverview(eventRows, completedCalls, failedCalls);
    },
  };
}

export interface ReportsService {
  getDashboardSummary(actor: AuthActor, eventId?: string): Promise<DashboardSummary>;
  getDashboardOverview(actor: AuthActor): Promise<DashboardOverview>;
}

export function createReportsService(
  repository: ReportsRepository = createPrismaReportsRepository()
): ReportsService {
  return {
    async getDashboardSummary(actor, eventId) {
      return repository.getDashboardSummary(actor.userId, eventId);
    },
    async getDashboardOverview(actor) {
      if (!repository.getDashboardOverview) {
        throw new Error("ReportsRepository does not implement getDashboardOverview");
      }
      const key = cacheKeys.userDashboard(actor.userId);
      const cached = await getCachedJson<DashboardOverview>(key);
      if (cached) {
        return cached;
      }
      const overview = await repository.getDashboardOverview(actor.userId);
      await setCachedJson(key, overview, 30);
      return overview;
    },
  };
}
