import { logger } from "@/shared/logging/logger";
import {
  assembleCallPrompt,
  createVoiceProvider,
  VOICE_PACKS,
  type VoicePack,
  type VoiceProvider,
} from "@/modules/voice-providers";
import type { AgentProvisioningStatus, PrismaClient } from "@prisma/client";

async function getDb(): Promise<PrismaClient> {
  const { prisma } = await import("@/infrastructure/database/prisma");
  return prisma;
}

export interface PublicEventAgentStatus {
  status: AgentProvisioningStatus;
  ready: boolean;
  voicePack: VoicePack;
  languageCode: string;
  agentName: string;
  lastError: string | null;
  provisionedAt: Date | null;
}

export interface ProvisionEventAgentInput {
  userId: string;
  eventId: string;
  title: string;
  scriptTemplate?: string | null;
  languageCode?: string | null;
  voicePack?: VoicePack;
}

const ALL_VALID_VOICE_IDS = new Set([
  ...VOICE_PACKS,
  "chhavi_hi_kids",
  "kunal_hi_kids",
  "ritu",
  "shubh_hi_ecomm",
  "male_1",
  "male_2",
  "female_1",
  "female_2",
]);

function normalizeVoicePack(raw?: string | null): VoicePack {
  if (raw && ALL_VALID_VOICE_IDS.has(raw)) {
    return raw as VoicePack;
  }
  return "ritu" as VoicePack;
}

function buildDefaultEventPrompt(title: string): string {
  return [
    `You are calling guests as an AI assistant on behalf of the host to invite them to "${title}".`,
    "Begin by politely disclosing that this is an automated AI invitation call.",
    "Share the event details clearly, ask whether they can attend, and politely record their response.",
    "If they are unsure or busy, thank them and let them know the host will follow up.",
  ].join(" ");
}

function getWebhookUrlForProvider(providerName: string): string | undefined {
  const baseUrl = process.env.NEXT_PUBLIC_APP_URL?.trim().replace(/\/+$/, "");
  if (!baseUrl || baseUrl.includes("localhost") || baseUrl.includes("127.0.0.1")) {
    return undefined;
  }
  if (providerName === "bolna") {
    return `${baseUrl}/api/v1/webhooks/bolna`;
  }
  return undefined;
}

/**
 * Strips internal provider names and external agent IDs so customer-facing APIs
 * never leak infrastructure details.
 */
export function toPublicEventAgentStatus(record: {
  status: AgentProvisioningStatus;
  voicePack: string;
  languageCode: string;
  agentName: string;
  lastError: string | null;
  provisionedAt: Date | null;
}): PublicEventAgentStatus {
  return {
    status: record.status,
    ready: record.status === "PROVISIONED",
    voicePack: normalizeVoicePack(record.voicePack),
    languageCode: record.languageCode,
    agentName: record.agentName,
    lastError: record.status === "FAILED" ? record.lastError : null,
    provisionedAt: record.provisionedAt,
  };
}

/**
 * Idempotently provisions or updates the dedicated AI voice agent for an Event.
 * Guarantees 1 Event = 1 Agent. Never throws unhandled errors when provider fails;
 * instead persists status=FAILED and lastError so the event can be retried safely.
 */
export async function provisionOrSyncEventAgent(
  input: ProvisionEventAgentInput,
  options?: { provider?: VoiceProvider }
): Promise<PublicEventAgentStatus> {
  const prisma = await getDb();
  const existing = await prisma.eventAgent.findUnique({
    where: { eventId: input.eventId },
  });

  const voicePack = input.voicePack ?? normalizeVoicePack(existing?.voicePack);
  const languageCode = input.languageCode?.trim() || existing?.languageCode || "hi-IN";
  const rawScript =
    input.scriptTemplate?.trim() || existing?.promptSnapshot || buildDefaultEventPrompt(input.title);

  // Assemble mandatory 4-layer prompt (Global Base + Event Base + User Prompt + Event Context)
  let prompt = rawScript;
  try {
    const eventRow = await prisma.event.findUnique({
      where: { id: input.eventId },
      select: {
        title: true,
        eventType: true,
        hostName: true,
        venue: true,
        venueAddress: true,
        startsAt: true,
        timezone: true,
        description: true,
        scriptTemplate: true,
        eventSpecificData: true,
      },
    });
    const assembled = await assembleCallPrompt({
      event: {
        eventType: eventRow?.eventType ?? null,
        eventTitle: eventRow?.title ?? input.title,
        hostName: eventRow?.hostName ?? null,
        eventDate: eventRow?.startsAt ?? null,
        timezone: eventRow?.timezone ?? "Asia/Kolkata",
        venue: eventRow?.venue ?? null,
        venueAddress: eventRow?.venueAddress ?? null,
        description: eventRow?.description ?? null,
        customerScript: input.scriptTemplate?.trim() || eventRow?.scriptTemplate || rawScript,
        eventSpecificData:
          eventRow?.eventSpecificData &&
          typeof eventRow.eventSpecificData === "object" &&
          !Array.isArray(eventRow.eventSpecificData)
            ? (eventRow.eventSpecificData as Record<string, unknown>)
            : null,
      },
      guest: { guestName: null },
      agentConfig: { voicePack },
    });
    prompt = assembled.finalPrompt;
  } catch (err) {
    logger.warn("Falling back to raw event prompt during agent sync", {
      eventId: input.eventId,
      error: err instanceof Error ? err.message : String(err),
    });
  }

  let provider: VoiceProvider;
  try {
    provider = options?.provider ?? createVoiceProvider();
  } catch (err) {
    const message = err instanceof Error ? err.message : "Voice provider configuration error";
    const failed = await prisma.eventAgent.upsert({
      where: { eventId: input.eventId },
      create: {
        userId: input.userId,
        eventId: input.eventId,
        provider: (process.env.VOICE_PROVIDER ?? "demo").trim().toLowerCase(),
        agentName: input.title,
        voicePack,
        languageCode,
        promptSnapshot: prompt,
        status: "FAILED",
        lastError: message,
      },
      update: {
        agentName: input.title,
        voicePack,
        languageCode,
        promptSnapshot: prompt,
        status: "FAILED",
        lastError: message,
      },
    });
    logger.warn("Event agent provisioning failed: provider unavailable", {
      eventId: input.eventId,
      error: message,
    });
    return toPublicEventAgentStatus(failed);
  }

  // Record PROVISIONING state before calling the external provider API.
  const current = await prisma.eventAgent.upsert({
    where: { eventId: input.eventId },
    create: {
      userId: input.userId,
      eventId: input.eventId,
      provider: provider.name,
      agentName: input.title,
      voicePack,
      languageCode,
      promptSnapshot: prompt,
      status: "PROVISIONING",
      lastError: null,
    },
    update: {
      provider: provider.name,
      agentName: input.title,
      voicePack,
      languageCode,
      status: "PROVISIONING",
      lastError: null,
    },
  });

  const agentInput = {
    eventId: input.eventId,
    agentName: input.title,
    prompt,
    languageCode,
    voicePack,
    webhookUrl: getWebhookUrlForProvider(provider.name),
  };

  try {
    const hasProviderAgent =
      existing &&
      existing.provider === provider.name &&
      typeof existing.providerAgentId === "string" &&
      existing.providerAgentId.length > 0;

    let result;
    if (hasProviderAgent && provider.updateAgent) {
      result = await provider.updateAgent(existing.providerAgentId!, agentInput);
    } else if (provider.createAgent) {
      result = await provider.createAgent(agentInput);
    } else {
      throw new Error(
        `Active provider does not support automatic agent provisioning yet.`
      );
    }

    const updated = await prisma.eventAgent.update({
      where: { id: current.id },
      data: {
        provider: result.provider,
        providerAgentId: result.providerAgentId,
        agentName: result.agentName,
        voicePack,
        languageCode,
        promptSnapshot: prompt,
        status: "PROVISIONED",
        lastError: null,
        provisionedAt: new Date(),
      },
    });

    logger.info("Event agent provisioned successfully", {
      eventId: input.eventId,
      provider: result.provider,
      agentName: result.agentName,
    });

    return toPublicEventAgentStatus(updated);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Agent provisioning failed";
    const failed = await prisma.eventAgent.update({
      where: { id: current.id },
      data: {
        status: "FAILED",
        lastError: message,
      },
    });

    logger.warn("Event agent provisioning failed", {
      eventId: input.eventId,
      provider: provider.name,
      error: message,
    });

    return toPublicEventAgentStatus(failed);
  }
}

export async function getPublicEventAgentStatus(
  eventId: string
): Promise<PublicEventAgentStatus | null> {
  const prisma = await getDb();
  const record = await prisma.eventAgent.findUnique({
    where: { eventId },
  });
  return record ? toPublicEventAgentStatus(record) : null;
}

/**
 * Server-internal lookup for backend call/campaign dispatch ONLY.
 * Never return the result of this function directly to browser clients.
 */
export async function getInternalEventAgent(eventId: string): Promise<{
  provider: string;
  providerAgentId: string | null;
  status: AgentProvisioningStatus;
  voicePack: string;
  languageCode: string;
} | null> {
  const prisma = await getDb();
  const record = await prisma.eventAgent.findUnique({
    where: { eventId },
    select: {
      provider: true,
      providerAgentId: true,
      status: true,
      voicePack: true,
      languageCode: true,
    },
  });
  return record;
}
