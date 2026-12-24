import { NextResponse } from "next/server";
import { withApiHandler } from "@/shared/api/api-response";
import { prisma } from "@/infrastructure/database/prisma";
import { requireAuth } from "@/modules/auth";

/**
 * Exports a strictly user-scoped JSON backup of business data before destructive resets.
 * Excludes passwords, session tokens, OAuth tokens, and provider secrets.
 */
export const GET = withApiHandler(async (request) => {
  const actor = await requireAuth(request);
  const userId = actor.userId;

  const [events, guests, campaigns, rsvps] = await Promise.all([
    prisma.event.findMany({
      where: { userId, deletedAt: null },
      select: {
        id: true,
        title: true,
        eventType: true,
        description: true,
        venue: true,
        venueAddress: true,
        startsAt: true,
        endsAt: true,
        timezone: true,
        languageCode: true,
        scriptTemplate: true,
        status: true,
        createdAt: true,
        updatedAt: true,
      },
    }),
    prisma.guest.findMany({
      where: { userId, deletedAt: null },
      select: {
        id: true,
        eventId: true,
        name: true,
        phoneE164: true,
        preferredLanguage: true,
        isEligible: true,
        createdAt: true,
      },
    }),
    prisma.campaign.findMany({
      where: { userId },
      select: {
        id: true,
        eventId: true,
        name: true,
        status: true,
        scheduledAt: true,
        startedAt: true,
        completedAt: true,
        createdAt: true,
      },
    }),
    prisma.rsvp.findMany({
      where: { userId },
      select: {
        id: true,
        eventId: true,
        guestId: true,
        status: true,
        source: true,
        notes: true,
        respondedAt: true,
      },
    }),
  ]);

  await prisma.auditLog.create({
    data: {
      userId,
      action: "DATA_BACKUP_EXPORTED",
      entityType: "User",
      entityId: userId,
      metadata: {
        events: events.length,
        guests: guests.length,
        campaigns: campaigns.length,
        rsvps: rsvps.length,
      },
    },
  });

  const payload = {
    exportedAt: new Date().toISOString(),
    version: "1.0",
    data: { events, guests, campaigns, rsvps },
  };

  return new NextResponse(JSON.stringify(payload, null, 2), {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="bakbak-backup-${new Date().toISOString().slice(0, 10)}.json"`,
      "Cache-Control": "no-store",
    },
  });
});
