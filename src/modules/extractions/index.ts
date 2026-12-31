import { getServerEnv } from "@/config/env";
import { logger } from "@/lib/logger";
import { prisma } from "@/lib/prisma";
import { createBolnaAgentClientFromEnv } from "@/modules/telephony";
import { createWebhooksService } from "@/modules/webhooks";

export interface ExtractionItem {
  category: string;
  name: string;
  value: string | null;
  confidence: number | null;
}

export interface ExtractionRow {
  callAttemptId: string;
  callJobId: string;
  eventId: string;
  eventTitle: string;
  guestName: string | null;
  guestPhone: string;
  callStatus: string;
  callDate: Date;
  durationSeconds: number | null;
  /** What the guest said on this call: Yes, No, Maybe, Callback, or null until extracted. */
  coming: string | null;
  /** How many people the guest said will come on this call. */
  people: number | null;
  /** Every answer Bolna pulled out of the call, whatever its name. */
  extractions: ExtractionItem[];
  transcript: string | null;
}

/** Flattens Bolna's `{category: {name: {objective, subjective, confidence}}}` into rows. */
export function flattenExtractedData(data: unknown): ExtractionItem[] {
  if (!data || typeof data !== "object") return [];
  const items: ExtractionItem[] = [];
  for (const [category, group] of Object.entries(data as Record<string, unknown>)) {
    if (!group || typeof group !== "object") continue;
    for (const [name, result] of Object.entries(group as Record<string, unknown>)) {
      if (!result || typeof result !== "object") continue;
      const r = result as Record<string, unknown>;
      const raw = r.objective ?? r.subjective ?? null;
      items.push({
        category,
        name,
        value: raw === null || raw === undefined ? null : String(raw),
        confidence: typeof r.confidence === "number" ? r.confidence : null,
      });
    }
  }
  return items;
}

/**
 * Asks Bolna about calls that have not finished or have no extraction yet, and saves what it says.
 * This lets results show up without Bolna being able to reach this server's webhook.
 */
export async function refreshBolnaCalls(userId: string): Promise<void> {
  const env = getServerEnv();
  if (!env.BOLNA_API_KEY) return;

  const open = await prisma.callAttempt.findMany({
    where: {
      userId,
      provider: "bolna",
      providerCallSid: { not: null },
      createdAt: { gt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000) },
      OR: [
        { status: { in: ["INITIATED", "QUEUED", "RINGING", "ANSWERED"] } },
        { status: "COMPLETED", transcript: { is: null } },
        { status: "COMPLETED", transcript: { is: { extractedRsvpStatus: "UNCLEAR" } } },
      ],
    },
    orderBy: { createdAt: "desc" },
    take: 15,
    select: { providerCallSid: true },
  });

  const client = createBolnaAgentClientFromEnv(env);
  const webhooks = createWebhooksService();
  await Promise.all(
    open.map(async (attempt) => {
      try {
        const execution = await client.getExecution(attempt.providerCallSid as string);
        await webhooks.processBolnaExecution(execution);
      } catch (error) {
        logger.warn("Could not refresh Bolna call", {
          reason: error instanceof Error ? error.message : "unknown",
        });
      }
    })
  );
}

/** Every Bolna call of this user, newest first, with what was extracted from it. */
export async function listBolnaExtractions(userId: string, eventId?: string): Promise<ExtractionRow[]> {
  const attempts = await prisma.callAttempt.findMany({
    where: { userId, provider: "bolna", ...(eventId ? { callJob: { eventId } } : {}) },
    orderBy: { createdAt: "desc" },
    take: 200,
    select: {
      id: true,
      callJobId: true,
      status: true,
      durationSeconds: true,
      createdAt: true,
      transcript: { select: { rawText: true, rawPayload: true } },
      callJob: {
        select: {
          eventId: true,
          guestId: true,
          event: { select: { title: true } },
          guest: { select: { name: true, phoneE164: true } },
        },
      },
    },
  });

  return attempts.map((a) => {
    const payload = a.transcript?.rawPayload as Record<string, unknown> | null | undefined;
    const extractions = flattenExtractedData(payload?.extracted_data);
    const answer = extractions.find((item) => item.name === "Attending")?.value ?? null;
    const count = Number.parseInt(extractions.find((item) => item.name === "Guest_Count")?.value ?? "", 10);
    const coming = answer && answer.toUpperCase() !== "NA" ? answer : null;
    return {
      callAttemptId: a.id,
      callJobId: a.callJobId,
      eventId: a.callJob.eventId,
      eventTitle: a.callJob.event.title,
      guestName: a.callJob.guest.name,
      guestPhone: a.callJob.guest.phoneE164,
      callStatus: a.status,
      callDate: a.createdAt,
      durationSeconds: a.durationSeconds,
      coming,
      people: coming?.toLowerCase() === "no" ? 0 : Number.isFinite(count) ? count : null,
      extractions,
      transcript: a.transcript?.rawText || null,
    };
  });
}
