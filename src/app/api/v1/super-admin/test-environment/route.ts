import { randomUUID } from "node:crypto";
import { z } from "zod";
import { ok, withApiHandler } from "@/lib/api-response";
import { prisma } from "@/lib/prisma";
import { parseJsonBody } from "@/lib/validation";
import { requirePlatformSuperAdmin } from "@/modules/organizations";
import {
  TEST_ENV_DEFAULT_RECIPIENTS,
  TEST_ENV_MAX_CONCURRENCY,
  TEST_ENV_MAX_RECIPIENTS,
  validateTestEnvironmentLimits,
} from "@/modules/super-admin-test/limits";
import {
  listRateCards,
  resetDemoEnvironment,
  seedDemoEnvironment,
  UNAVAILABLE_COST_MESSAGE,
  computeUnitCostPaise,
} from "@/modules/organizations/cost-accounting.service";
import { getVoiceRegistry } from "@/modules/voice/tts-compatibility";
import { EVENT_CATEGORY_DEFINITIONS, EVENT_CATEGORY_IDS } from "@/modules/voice/event-categories";
import { normalizeIndiaPhoneE164 } from "@/modules/super-admin-test/test-portal.service";
import { NotFoundError, ValidationError } from "@/lib/errors";

const createTestSetupSchema = z.object({
  action: z.enum([
    "CREATE_DEMO",
    "UPDATE_EVENT",
    "ADD_GUESTS",
    "DELETE_GUEST",
    "RESET",
    "SEED_DEMO",
    "RESET_DEMO",
    "SIMULATE_CALL",
  ]),
  title: z.string().trim().min(2).max(120).optional(),
  eventType: z.string().trim().min(2).max(60).optional(),
  description: z.string().trim().max(500).optional(),
  organizerName: z.string().trim().max(100).optional(),
  venue: z.string().trim().max(160).optional(),
  venueAddress: z.string().trim().max(240).optional(),
  eventTheme: z.string().trim().max(100).optional(),
  dressCode: z.string().trim().max(100).optional(),
  additionalEventDetails: z.string().trim().max(400).optional(),
  startsAt: z.string().optional(),
  voiceId: z.string().trim().min(1).optional(),
  agentGender: z.enum(["male", "female"]).optional(),
  languageCode: z.string().trim().min(2).max(16).optional(),
  recipientLimit: z.number().int().min(1).max(100).optional(),
  eventId: z.string().trim().min(1).optional(),
  guestId: z.string().trim().min(1).optional(),
  durationSeconds: z.number().int().min(5).max(120).optional(),
  recipients: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(100),
        phoneE164: z.string().trim().min(10).max(20),
      })
    )
    .optional(),
});

async function resolveOrCreateVoiceProfile(userId: string, voiceId?: string) {
  if (!voiceId) return null;
  const voice = getVoiceRegistry({ activeOnly: true }).find((v) => v.voiceId === voiceId);
  if (!voice) {
    throw new ValidationError(`Unsupported or inactive voiceId: ${voiceId}`);
  }
  const existing = await prisma.voiceProfile.findFirst({
    where: { userId, speakerId: voice.voiceId, isActive: true },
    select: { id: true, gender: true, languageCode: true },
  });
  if (existing) return existing;
  return prisma.voiceProfile.create({
    data: {
      id: randomUUID(),
      userId,
      name: voice.displayName,
      provider: voice.provider,
      speakerId: voice.voiceId,
      languageCode: voice.languageSupport[0] ?? "hi-IN",
      gender: voice.gender,
      isPreset: false,
      isActive: true,
    },
    select: { id: true, gender: true, languageCode: true },
  });
}

export const GET = withApiHandler(async (request) => {
  const admin = await requirePlatformSuperAdmin(request);
  const [events, recentTestAttempts] = await Promise.all([
    prisma.event.findMany({
      where: { userId: admin.userId, deletedAt: null },
      orderBy: { updatedAt: "desc" },
      take: 15,
      select: {
        id: true,
        title: true,
        eventType: true,
        description: true,
        organizerName: true,
        startsAt: true,
        venue: true,
        venueAddress: true,
        eventTheme: true,
        dressCode: true,
        additionalEventDetails: true,
        agentGender: true,
        languageCode: true,
        defaultVoiceProfile: {
          select: { id: true, speakerId: true, name: true, gender: true, languageCode: true },
        },
        guests: {
          where: { deletedAt: null },
          orderBy: { createdAt: "desc" },
          take: 10,
          select: {
            id: true,
            name: true,
            phoneE164: true,
            preferredLanguage: true,
            isEligible: true,
            rsvp: {
              select: { status: true, headcount: true, notes: true },
            },
          },
        },
        _count: { select: { guests: true, campaigns: true, rsvps: true } },
      },
    }),
    prisma.callAttempt.findMany({
      where: { idempotencyKey: { startsWith: "test-" } },
      orderBy: { createdAt: "desc" },
      take: 15,
      select: {
        id: true,
        providerCallSid: true,
        status: true,
        durationSeconds: true,
        endReason: true,
        createdAt: true,
        endedAt: true,
        callJob: {
          select: {
            event: { select: { id: true, title: true } },
            guest: { select: { id: true, name: true } },
          },
        },
        transcript: {
          select: {
            rawText: true,
            detectedLanguage: true,
            extractedRsvpStatus: true,
          },
        },
      },
    }),
  ]);

  return ok({
    walletExemptForSuperAdmin: true,
    limits: {
      defaultRecipients: TEST_ENV_DEFAULT_RECIPIENTS,
      maxRecipients: TEST_ENV_MAX_RECIPIENTS,
      maxConcurrency: TEST_ENV_MAX_CONCURRENCY,
      autoRetry: false,
    },
    categories: EVENT_CATEGORY_IDS.map((id) => ({
      id,
      displayName: EVENT_CATEGORY_DEFINITIONS[id].displayName,
    })),
    voices: getVoiceRegistry({ activeOnly: true }),
    demoEvents: events,
    recentTestAttempts,
  });
});

export const POST = withApiHandler(async (request) => {
  const admin = await requirePlatformSuperAdmin(request);
  const body = await parseJsonBody(request, createTestSetupSchema);

  if (body.action === "SEED_DEMO") {
    return ok(await seedDemoEnvironment(admin), 201);
  }
  if (body.action === "RESET_DEMO") {
    return ok(await resetDemoEnvironment(admin));
  }
  if (body.action === "SIMULATE_CALL") {
    const durationSeconds = body.durationSeconds ?? 45;
    const rateCards = (await listRateCards()).filter((r) => r.isActive && r.isVerified);
    const findRate = (provider: string, service: string) =>
      rateCards.find((r) => r.provider === provider && r.service === service);

    const exotelRate = findRate("exotel", "voice");
    const sttRate = findRate("sarvam", "stt");
    const llmRate = findRate("sarvam", "llm");
    const ttsRate = findRate("sarvam", "tts");

    const ttsChars = 210;
    const llmTokens = 540;
    const exotelCost = exotelRate
      ? computeUnitCostPaise(Math.ceil(durationSeconds / 60), exotelRate.unit, exotelRate.ratePaise)
      : null;
    const sttCost = sttRate
      ? computeUnitCostPaise(durationSeconds, sttRate.unit, sttRate.ratePaise)
      : null;
    const llmCost = llmRate
      ? computeUnitCostPaise(llmTokens, llmRate.unit, llmRate.ratePaise)
      : null;
    const ttsCost = ttsRate
      ? computeUnitCostPaise(ttsChars, ttsRate.unit, ttsRate.ratePaise)
      : null;

    const allVerified = exotelCost !== null && sttCost !== null && llmCost !== null && ttsCost !== null;
    const subtotal = allVerified ? exotelCost + sttCost + llmCost + ttsCost : null;
    const taxPaise = subtotal !== null ? Math.round(subtotal * 0.18) : 0;
    const estimatedProviderCostPaise = subtotal !== null ? subtotal + taxPaise : null;
    const customerChargePaise = 500;
    const grossMarginPaise =
      estimatedProviderCostPaise !== null ? customerChargePaise - estimatedProviderCostPaise : null;

    const ev = body.eventId
      ? await prisma.event.findFirst({ where: { id: body.eventId, deletedAt: null } })
      : await prisma.event.findFirst({
          where: { userId: admin.userId, deletedAt: null },
          orderBy: { createdAt: "desc" },
        });
    if (!ev) {
      return ok({ simulated: false, message: "Create a demo event first before simulating a call." });
    }
    const guest =
      (await prisma.guest.findFirst({ where: { eventId: ev.id } })) ??
      (await prisma.guest.create({
        data: {
          id: randomUUID(),
          userId: ev.userId,
          eventId: ev.id,
          name: "Simulated Guest",
          phoneE164: "+919999988888",
        },
      }));
    const camp =
      (await prisma.campaign.findFirst({ where: { eventId: ev.id } })) ??
      (await prisma.campaign.create({
        data: {
          id: randomUUID(),
          userId: ev.userId,
          eventId: ev.id,
          name: `${ev.title} Simulation`,
          status: "ACTIVE",
        },
      }));
    const job = await prisma.callJob.create({
      data: {
        id: randomUUID(),
        userId: ev.userId,
        eventId: ev.id,
        campaignId: camp.id,
        guestId: guest.id,
        idempotencyKey: `test-sim-job:${randomUUID()}`,
        status: "COMPLETED",
      },
    });
    const attempt = await prisma.callAttempt.create({
      data: {
        id: randomUUID(),
        userId: ev.userId,
        callJobId: job.id,
        attemptNo: 1,
        provider: "demo-simulator",
        providerCallSid: `sim_${randomUUID().slice(0, 10)}`,
        idempotencyKey: `test-sim:${randomUUID()}`,
        status: "COMPLETED",
        durationSeconds,
        endedAt: new Date(),
      },
    });
    const costRecord = await prisma.callCostRecord.create({
      data: {
        callAttemptId: attempt.id,
        organizationId: ev.organizationId,
        eventId: ev.id,
        isDemo: true,
        durationSeconds,
        exotelUnits: Math.ceil(durationSeconds / 60),
        exotelCostPaise: exotelCost,
        sttUnits: durationSeconds,
        sttCostPaise: sttCost,
        llmTokens,
        llmCostPaise: llmCost,
        ttsChars,
        ttsCostPaise: ttsCost,
        taxPaise,
        estimatedProviderCostPaise,
        customerChargePaise,
        grossMarginPaise,
        reconciliationStatus: allVerified ? "ESTIMATED" : "UNAVAILABLE",
        rateNote: allVerified ? "Calculated from active verified rate cards" : UNAVAILABLE_COST_MESSAGE,
      },
    });
    await prisma.auditLog
      .create({
        data: {
          userId: admin.userId,
          actorId: admin.userId,
          action: "SUPER_ADMIN_SIMULATE_DEMO_CALL",
          entityType: "CallAttempt",
          entityId: attempt.id,
          metadata: {
            isDemo: true,
            durationSeconds,
            reconciliationStatus: costRecord.reconciliationStatus,
          },
        },
      })
      .catch(() => undefined);
    return ok({ simulated: true, attempt, costRecord }, 201);
  }

  if (body.action === "RESET") {
    const now = new Date();
    const res = await prisma.event.updateMany({
      where: { userId: admin.userId, deletedAt: null, title: { startsWith: "[TEST]" } },
      data: { deletedAt: now },
    });
    await prisma.auditLog
      .create({
        data: {
          userId: admin.userId,
          actorId: admin.userId,
          action: "SUPER_ADMIN_TEST_ENV_RESET",
          entityType: "TestEnvironment",
          entityId: admin.userId,
          metadata: { archivedDemoEvents: res.count },
        },
      })
      .catch(() => undefined);
    return ok({ reset: true, archivedDemoEvents: res.count });
  }

  if (body.action === "UPDATE_EVENT") {
    if (!body.eventId) {
      throw new ValidationError("eventId is required to update a test event.");
    }
    const existing = await prisma.event.findFirst({
      where: { id: body.eventId, userId: admin.userId, deletedAt: null },
      select: { id: true },
    });
    if (!existing) {
      throw new NotFoundError("Test event not found.");
    }
    const voiceProfile = await resolveOrCreateVoiceProfile(admin.userId, body.voiceId);
    const updated = await prisma.event.update({
      where: { id: existing.id },
      data: {
        ...(body.title ? { title: body.title.trim() } : {}),
        ...(body.eventType ? { eventType: body.eventType } : {}),
        ...(body.description !== undefined ? { description: body.description || null } : {}),
        ...(body.organizerName !== undefined ? { organizerName: body.organizerName || null } : {}),
        ...(body.venue !== undefined ? { venue: body.venue || null } : {}),
        ...(body.venueAddress !== undefined ? { venueAddress: body.venueAddress || null } : {}),
        ...(body.eventTheme !== undefined ? { eventTheme: body.eventTheme || null } : {}),
        ...(body.dressCode !== undefined ? { dressCode: body.dressCode || null } : {}),
        ...(body.additionalEventDetails !== undefined
          ? { additionalEventDetails: body.additionalEventDetails || null }
          : {}),
        ...(body.agentGender ? { agentGender: body.agentGender } : {}),
        ...(body.languageCode ? { languageCode: body.languageCode } : {}),
        ...(body.startsAt ? { startsAt: new Date(body.startsAt) } : {}),
        ...(voiceProfile
          ? {
              defaultVoiceProfileId: voiceProfile.id,
              ...(voiceProfile.gender && !body.agentGender
                ? { agentGender: voiceProfile.gender }
                : {}),
            }
          : {}),
      },
    });
    await prisma.auditLog
      .create({
        data: {
          userId: admin.userId,
          actorId: admin.userId,
          action: "SUPER_ADMIN_TEST_ENV_UPDATE_EVENT",
          entityType: "Event",
          entityId: updated.id,
          metadata: { title: updated.title, voiceId: body.voiceId ?? null },
        },
      })
      .catch(() => undefined);
    return ok({ updated: true, event: updated });
  }

  if (body.action === "ADD_GUESTS") {
    if (!body.eventId) {
      throw new ValidationError("eventId is required to add guests.");
    }
    const existingEvent = await prisma.event.findFirst({
      where: { id: body.eventId, userId: admin.userId, deletedAt: null },
      select: { id: true, languageCode: true },
    });
    if (!existingEvent) {
      throw new NotFoundError("Test event not found.");
    }
    const recipients = body.recipients ?? [];
    if (recipients.length === 0) {
      throw new ValidationError("Provide at least one guest to add.");
    }
    const currentGuestCount = await prisma.guest.count({
      where: { eventId: existingEvent.id, deletedAt: null },
    });
    await validateTestEnvironmentLimits({
      recipientCount: currentGuestCount + recipients.length,
    });
    const normalizedGuests = recipients.map((r) => ({
      id: randomUUID(),
      userId: admin.userId,
      eventId: existingEvent.id,
      name: r.name.trim(),
      phoneE164: normalizeIndiaPhoneE164(r.phoneE164),
      preferredLanguage: existingEvent.languageCode || "hi-IN",
      isEligible: true,
    }));
    await prisma.guest.createMany({
      data: normalizedGuests,
      skipDuplicates: true,
    });
    return ok({ added: normalizedGuests.length, eventId: existingEvent.id }, 201);
  }

  if (body.action === "DELETE_GUEST") {
    if (!body.guestId) {
      throw new ValidationError("guestId is required to remove a test guest.");
    }
    const res = await prisma.guest.updateMany({
      where: { id: body.guestId, userId: admin.userId, deletedAt: null },
      data: { deletedAt: new Date() },
    });
    return ok({ deleted: res.count > 0 });
  }

  const recipients = body.recipients ?? [];
  await validateTestEnvironmentLimits({
    recipientCount: recipients.length,
    requestedLimit: body.recipientLimit,
    voiceId: body.voiceId,
  });
  const voiceProfile = await resolveOrCreateVoiceProfile(admin.userId, body.voiceId);

  const title = body.title?.trim() || "[TEST] Demo Invitation Event";
  const taggedTitle = title.startsWith("[TEST]") ? title : `[TEST] ${title}`;
  const event = await prisma.event.create({
    data: {
      id: randomUUID(),
      userId: admin.userId,
      title: taggedTitle,
      eventType: body.eventType ?? "birthday_party",
      description: body.description || null,
      organizerName: body.organizerName || null,
      venue: body.venue || "Demo Venue",
      venueAddress: body.venueAddress || null,
      eventTheme: body.eventTheme || null,
      dressCode: body.dressCode || null,
      additionalEventDetails: body.additionalEventDetails || null,
      agentGender: body.agentGender ?? voiceProfile?.gender ?? "male",
      languageCode: body.languageCode ?? voiceProfile?.languageCode ?? "hi-IN",
      defaultVoiceProfileId: voiceProfile?.id ?? null,
      startsAt: body.startsAt ? new Date(body.startsAt) : new Date(Date.now() + 86_400_000),
      status: "ACTIVE",
    },
  });

  if (recipients.length > 0) {
    await prisma.guest.createMany({
      data: recipients.map((r) => ({
        id: randomUUID(),
        userId: admin.userId,
        eventId: event.id,
        name: r.name,
        phoneE164: normalizeIndiaPhoneE164(r.phoneE164),
        preferredLanguage: event.languageCode || "hi-IN",
        isEligible: true,
      })),
      skipDuplicates: true,
    });
  }

  await prisma.auditLog
    .create({
      data: {
        userId: admin.userId,
        actorId: admin.userId,
        action: "SUPER_ADMIN_TEST_ENV_CREATE_DEMO",
        entityType: "Event",
        entityId: event.id,
        metadata: {
          title: event.title,
          voiceId: body.voiceId ?? "shubh_enhi_ads",
          recipientCount: recipients.length,
          maxRecipientsEnforced: TEST_ENV_MAX_RECIPIENTS,
        },
      },
    })
    .catch(() => undefined);

  return ok({ event, recipientCount: recipients.length, limitsEnforced: TEST_ENV_MAX_RECIPIENTS }, 201);
});
