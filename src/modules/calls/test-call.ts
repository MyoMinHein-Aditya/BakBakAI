import { getServerEnv } from "@/config/env";
import { AppError, ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import type { AuthActor } from "@/modules/auth";
import { createPrismaCallsRepository } from "@/modules/calls/calls.repository";
import { createComplianceService } from "@/modules/compliance";
import { tryNormalizePhoneE164 } from "@/modules/guests/phone";
import { createTelephonyAdapter } from "@/modules/telephony";
import { walletCallBilling } from "@/modules/wallet";
import { buildIdempotencyKey } from "@/workers/queues";

export const TEST_CALL_CAMPAIGN_NAME = "परीक्षण कॉल";
const COOLDOWN_MS = 60_000;

/**
 * Rings one number with the event's script and voice so the host can hear the call first.
 * A number that is not already a guest is stored as a hidden guest (soft-deleted), so it never
 * appears in the guest list and is never dialled by a real campaign.
 */
export async function placeTestCall(
  actor: AuthActor,
  eventId: string,
  input: { phone: string; script: string; voiceProfileId?: string | null }
) {
  const phone = tryNormalizePhoneE164(input.phone);
  if (!phone.ok) throw new ValidationError(phone.reason);

  const event = await prisma.event.findFirst({
    where: { id: eventId, deletedAt: null },
    include: { user: { select: { name: true } } },
  });
  if (!event) throw new NotFoundError("Event not found");
  if (event.userId !== actor.userId) throw new ForbiddenError("You do not have access to this event");

  if (input.voiceProfileId) {
    const voice = await prisma.voiceProfile.findFirst({
      where: { id: input.voiceProfileId, OR: [{ userId: actor.userId }, { userId: null }] },
      select: { id: true },
    });
    if (!voice) throw new NotFoundError("Voice not found");
  }

  const blocked = await createComplianceService().findOptedOutPhones(actor.userId, [phone.phoneE164]);
  if (blocked.has(phone.phoneE164)) throw new ConflictError("This number has opted out of calls");

  const recent = await prisma.campaign.count({
    where: {
      userId: actor.userId,
      name: TEST_CALL_CAMPAIGN_NAME,
      createdAt: { gt: new Date(Date.now() - COOLDOWN_MS) },
    },
  });
  if (recent > 0) throw new ConflictError("Please wait a minute before the next test call");

  const adapter = createTelephonyAdapter(getServerEnv());
  if (adapter.provider === "bolna") {
    throw new ConflictError("Test calls are not available with the Bolna provider yet");
  }
  const isLive = adapter.mode === "LIVE_PROVIDER";
  if (isLive) await walletCallBilling.assertCanAfford(actor.userId, 1);

  const guest =
    (await prisma.guest.findUnique({
      where: { eventId_phoneE164: { eventId, phoneE164: phone.phoneE164 } },
    })) ??
    (await prisma.guest.create({
      data: {
        userId: actor.userId,
        eventId,
        name: event.user.name ?? "अतिथि",
        phoneE164: phone.phoneE164,
        isEligible: false,
        deletedAt: new Date(),
      },
    }));

  const campaign = await prisma.campaign.create({
    data: {
      userId: actor.userId,
      eventId,
      name: TEST_CALL_CAMPAIGN_NAME,
      voiceProfileId: input.voiceProfileId ?? null,
      scriptTemplate: input.script,
      status: "COMPLETED",
      startedAt: new Date(),
      completedAt: new Date(),
      maxAttempts: 1,
    },
  });

  const repository = createPrismaCallsRepository();
  const { job } = await repository.findOrCreateCallJob({
    userId: actor.userId,
    eventId,
    campaignId: campaign.id,
    guestId: guest.id,
    idempotencyKey: buildIdempotencyKey("calljob", campaign.id, guest.id),
    maxAttempts: 1,
  });
  const idempotencyKey = buildIdempotencyKey("attempt", job.id, 1);
  const attempt = await repository.createAttempt({
    userId: actor.userId,
    callJobId: job.id,
    attemptNo: 1,
    idempotencyKey,
    provider: adapter.provider,
    startedAt: new Date(),
  });

  const result = await adapter.initiateCall({
    callJobId: job.id,
    attemptNo: 1,
    idempotencyKey,
    toPhoneE164: phone.phoneE164,
    guestName: guest.name,
    scriptTemplate: input.script,
    languageCode: event.languageCode,
    mode: adapter.mode,
    context: {
      eventTitle: event.title,
      eventStartsAt: event.startsAt,
      eventVenue: event.venue,
      timezone: event.timezone,
      hostName: event.user.name,
    },
  });

  await repository.completeAttempt(attempt.id, {
    provider: result.provider,
    providerCallSid: result.providerCallSid,
    status: result.status,
    durationSeconds: result.durationSeconds,
    endedAt: result.status === "INITIATED" ? null : new Date(),
    errorCode: result.errorCode,
    errorMessage: result.errorMessage,
  });
  await repository.updateCallJob(job.id, {
    status: result.status,
    attemptCount: 1,
    lastErrorCode: result.errorCode ?? null,
    lastErrorMessage: result.errorMessage ?? null,
  });

  if (result.status === "FAILED") {
    throw new AppError("TEST_CALL_FAILED", `The call was not placed: ${result.errorMessage ?? "unknown reason"}`, 502);
  }
  return { live: isLive, status: result.status, callJobId: job.id };
}
