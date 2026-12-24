import { z } from "zod";
import { ok, withApiHandler } from "@/shared/api/api-response";
import { ValidationError } from "@/shared/errors/errors";
import { validateInput } from "@/shared/validation/validation";
import { requireAuth } from "@/modules/auth";
import { provisionOrSyncEventAgent } from "@/modules/event-agents";
import { createEventService, prismaEventRepository } from "@/modules/events";
import { BOLNA_VERIFIED_VOICE_CATALOG } from "@/modules/voice-providers/bolna-catalog";
import type { VoicePack } from "@/modules/voice-providers";

const eventService = createEventService(prismaEventRepository);

const ALLOWED_VOICE_IDS = [
  ...BOLNA_VERIFIED_VOICE_CATALOG.map((v) => v.id),
  "adult_male",
  "adult_female",
  "male_1",
  "male_2",
  "female_1",
  "female_2",
  "child_male",
  "child_female",
] as const;

const provisionAgentBodySchema = z
  .object({
    voicePack: z.enum(ALLOWED_VOICE_IDS as unknown as [string, ...string[]]).optional(),
  })
  .strict();

export const POST = withApiHandler<{ eventId: string }>(async (request, context) => {
  const actor = await requireAuth(request);
  const { eventId } = await context.params;
  const event = await eventService.getEventById(actor, eventId);

  const rawText = await request.text();
  let parsedJson: unknown = {};
  if (rawText.trim().length > 0) {
    try {
      parsedJson = JSON.parse(rawText);
    } catch {
      throw new ValidationError("Invalid JSON request body");
    }
  }

  const input = validateInput(provisionAgentBodySchema, parsedJson);

  const agent = await provisionOrSyncEventAgent({
    userId: event.userId,
    eventId: event.id,
    title: event.title,
    scriptTemplate: event.scriptTemplate,
    languageCode: event.languageCode,
    voicePack: input.voicePack as VoicePack | undefined,
  });

  return ok({ eventId: event.id, agent }, 200);
});
