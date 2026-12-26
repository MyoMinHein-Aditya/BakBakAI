import { ok, withApiHandler } from "@/lib/api-response";
import { prisma } from "@/lib/prisma";
import { requirePlatformSuperAdmin } from "@/modules/organizations";

export const GET = withApiHandler(async (request) => {
  await requirePlatformSuperAdmin(request);
  const url = new URL(request.url);
  const demoFilter = url.searchParams.get("mode"); // "demo" | "production" | null

  const [attempts, orgs, costRecords] = await Promise.all([
    prisma.callAttempt.findMany({
      orderBy: { createdAt: "desc" },
      take: 60,
      select: {
        id: true,
        provider: true,
        status: true,
        durationSeconds: true,
        createdAt: true,
        endedAt: true,
        userId: true,
        callJob: {
          select: {
            campaign: { select: { name: true } },
            event: { select: { title: true, organizationId: true } },
          },
        },
      },
    }),
    prisma.organization.findMany({
      where: { deletedAt: null },
      select: { id: true, name: true, ownerId: true, isDemo: true },
    }),
    prisma.callCostRecord.findMany({
      select: {
        callAttemptId: true,
        ttsChars: true,
        llmTokens: true,
        sttUnits: true,
        isDemo: true,
        reconciliationStatus: true,
      },
    }),
  ]);

  const orgById = new Map(orgs.map((o) => [o.id, o]));
  const orgByOwner = new Map(orgs.map((o) => [o.ownerId, o]));
  const costByAttempt = new Map(costRecords.map((c) => [c.callAttemptId, c]));

  const rows = attempts
    .map((a) => {
      const org =
        (a.callJob.event.organizationId ? orgById.get(a.callJob.event.organizationId) : undefined) ??
        orgByOwner.get(a.userId);
      const cost = costByAttempt.get(a.id);
      const isDemo = Boolean(cost?.isDemo || org?.isDemo || a.provider === "demo-simulator");
      return {
        callAttemptId: a.id,
        organizationName: org?.name ?? "Unassigned",
        eventTitle: a.callJob.event.title,
        campaignName: a.callJob.campaign.name,
        provider: a.provider,
        status: a.status,
        durationSeconds: a.durationSeconds ?? 0,
        sttSeconds: cost?.sttUnits ?? a.durationSeconds ?? 0,
        llmTokens: cost?.llmTokens ?? 0,
        ttsChars: cost?.ttsChars ?? 0,
        reconciliationStatus: cost?.reconciliationStatus ?? "UNAVAILABLE",
        isDemo,
        createdAt: a.createdAt,
      };
    })
    .filter((r) => {
      if (demoFilter === "demo") return r.isDemo;
      if (demoFilter === "production") return !r.isDemo;
      return true;
    });

  return ok({
    summary: {
      totalObserved: rows.length,
      productionCalls: rows.filter((r) => !r.isDemo).length,
      demoCalls: rows.filter((r) => r.isDemo).length,
      totalDurationSeconds: rows.reduce((acc, r) => acc + r.durationSeconds, 0),
    },
    rows,
  });
});
