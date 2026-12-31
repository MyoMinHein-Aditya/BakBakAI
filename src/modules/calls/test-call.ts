import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import type { AuthActor } from "@/modules/auth";
import { tryNormalizePhoneE164 } from "@/modules/guests/phone";

const COOLDOWN_MS = 60_000;

/**
 * Lets the host ring a number they type, such as their own, to hear the call first. A number that
 * is not already a guest is stored as a hidden (soft-deleted) guest, so it stays out of the guest
 * list and no campaign dials it. Adding it as a guest later restores the same row.
 */
export async function resolveTypedTestGuest(
  actor: AuthActor,
  eventId: string,
  rawPhone: string
): Promise<string> {
  const phone = tryNormalizePhoneE164(rawPhone);
  if (!phone.ok) throw new ValidationError(phone.reason);

  const event = await prisma.event.findFirst({
    where: { id: eventId, deletedAt: null },
    select: { userId: true, user: { select: { name: true } } },
  });
  if (!event) throw new NotFoundError("Event not found");
  if (event.userId !== actor.userId && actor.role !== "admin") {
    throw new ForbiddenError("You do not have access to this event");
  }

  // Stops one account ringing numbers in quick succession.
  const recent = await prisma.campaign.count({
    where: {
      userId: event.userId,
      name: { startsWith: "Single Test Call" },
      createdAt: { gt: new Date(Date.now() - COOLDOWN_MS) },
    },
  });
  if (recent > 0) throw new ConflictError("Please wait a minute before the next test call");

  const guest = await prisma.guest.upsert({
    where: { eventId_phoneE164: { eventId, phoneE164: phone.phoneE164 } },
    update: {},
    create: {
      userId: event.userId,
      eventId,
      name: event.user.name ?? "अतिथि",
      phoneE164: phone.phoneE164,
      deletedAt: new Date(),
    },
    select: { id: true },
  });
  return guest.id;
}
