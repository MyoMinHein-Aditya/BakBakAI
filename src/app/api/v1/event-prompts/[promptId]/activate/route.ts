import { ok, withApiHandler } from "@/shared/api/api-response";
import { requireAuth } from "@/modules/auth";
import { activatePromptVersion } from "@/modules/event-templates";

export const POST = withApiHandler<{ promptId: string }>(async (request, context) => {
  const actor = await requireAuth(request);
  const { promptId } = await context.params;
  const activated = await activatePromptVersion(actor, promptId);
  return ok(activated);
});
