import { z } from "zod";
import { ok, withApiHandler } from "@/shared/api/api-response";
import { parseJsonBody } from "@/shared/validation/validation";
import { requireAuth } from "@/modules/auth";
import {
  createPromptVersion,
  listActiveBasePrompts,
  listPromptVersions,
  resetToDefaultPrompt,
} from "@/modules/event-templates";

const createPromptSchema = z
  .object({
    eventType: z.string().trim().min(1),
    promptName: z.string().trim().min(1).max(160).optional(),
    promptContent: z.string().trim().min(20).max(8000),
  })
  .strict();

const resetPromptSchema = z
  .object({
    eventType: z.string().trim().min(1),
  })
  .strict();

export const GET = withApiHandler(async (request) => {
  await requireAuth(request);
  const { searchParams } = new URL(request.url);
  const eventType = searchParams.get("eventType");
  const versions = searchParams.get("versions") === "true";

  if (eventType && versions) {
    const history = await listPromptVersions(eventType);
    return ok(history);
  }

  const prompts = await listActiveBasePrompts();
  return ok(prompts);
});

export const POST = withApiHandler(async (request) => {
  const actor = await requireAuth(request);
  const input = await parseJsonBody(request, createPromptSchema);
  const created = await createPromptVersion(actor, input);
  return ok(created, 201);
});

export const DELETE = withApiHandler(async (request) => {
  const actor = await requireAuth(request);
  const input = await parseJsonBody(request, resetPromptSchema);
  const restored = await resetToDefaultPrompt(actor, input.eventType);
  return ok(restored);
});
