import { z } from "zod";
import { ok, withApiHandler } from "@/shared/api/api-response";
import { parseJsonBody } from "@/shared/validation/validation";
import { requireAuth } from "@/modules/auth";
import {
  createGlobalPromptVersion,
  getActiveGlobalBasePrompt,
  listGlobalPromptVersions,
} from "@/modules/event-templates";

const createGlobalPromptSchema = z
  .object({
    promptKey: z.string().trim().min(1).max(120).optional(),
    promptContent: z.string().trim().min(100).max(16000),
  })
  .strict();

export const GET = withApiHandler(async (request) => {
  await requireAuth(request);
  const { searchParams } = new URL(request.url);
  const versions = searchParams.get("versions") === "true";
  const promptKey = searchParams.get("promptKey") ?? undefined;

  if (versions) {
    const history = await listGlobalPromptVersions({ promptKey });
    return ok(history);
  }

  const active = await getActiveGlobalBasePrompt({ promptKey });
  return ok(active);
});

export const POST = withApiHandler(async (request) => {
  const actor = await requireAuth(request);
  const input = await parseJsonBody(request, createGlobalPromptSchema);
  const created = await createGlobalPromptVersion(actor, input);
  return ok(created, 201);
});
