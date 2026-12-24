import { ok, withApiHandler } from "@/shared/api/api-response";
import { prisma } from "@/infrastructure/database/prisma";
import { pingRedis } from "@/infrastructure/cache/redis";
import { requireAuth } from "@/modules/auth";

/**
 * Returns database health + strictly user-scoped data counts for the
 * Data & Reset management interface. Never exposes SQL, credentials, or other users' data.
 */
export const GET = withApiHandler(async (request) => {
  const actor = await requireAuth(request);
  const userId = actor.userId;

  let databaseOk = false;
  let dbLatencyMs: number | null = null;
  const start = Date.now();
  try {
    await prisma.$queryRaw`SELECT 1`;
    databaseOk = true;
    dbLatencyMs = Date.now() - start;
  } catch {
    databaseOk = false;
  }

  const redisHealth = await pingRedis();

  const [
    totalEvents,
    totalGuests,
    totalCampaigns,
    totalCalls,
    totalRsvps,
    events,
    lastBackupLog,
  ] = await Promise.all([
    prisma.event.count({ where: { userId, deletedAt: null } }),
    prisma.guest.count({ where: { userId, deletedAt: null } }),
    prisma.campaign.count({ where: { userId } }),
    prisma.callJob.count({ where: { userId } }),
    prisma.rsvp.count({ where: { userId } }),
    prisma.event.findMany({
      where: { userId, deletedAt: null },
      orderBy: { updatedAt: "desc" },
      select: {
        id: true,
        title: true,
        updatedAt: true,
        _count: {
          select: {
            guests: { where: { deletedAt: null } },
            campaigns: true,
            callJobs: true,
            rsvps: true,
          },
        },
      },
    }),
    prisma.auditLog.findFirst({
      where: { userId, action: "DATA_BACKUP_EXPORTED" },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    }),
  ]);

  return ok(
    {
      health: {
        database: databaseOk ? "ok" : "unavailable",
        databaseLatencyMs: dbLatencyMs,
        redis: redisHealth.ok ? "ok" : "unavailable",
      },
      counts: {
        totalEvents,
        totalGuests,
        totalCampaigns,
        totalCalls,
        totalRsvps,
      },
      lastBackupAt: lastBackupLog?.createdAt ?? null,
      events: events.map((ev) => ({
        id: ev.id,
        title: ev.title,
        updatedAt: ev.updatedAt,
        guests: ev._count.guests,
        campaigns: ev._count.campaigns,
        calls: ev._count.callJobs,
        rsvps: ev._count.rsvps,
      })),
    },
    200
  );
});
