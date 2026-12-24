import { ok, withApiHandler } from "@/shared/api/api-response";
import { parseJsonBody } from "@/shared/validation/validation";
import { requireAuth } from "@/modules/auth";
import { createRsvpsService, updateRsvpSchema } from "@/modules/rsvps";

const rsvpsService = createRsvpsService();

export const PATCH = withApiHandler<{ rsvpId: string }>(async (request, context) => {
  const actor = await requireAuth(request);
  const { rsvpId } = await context.params;
  const input = await parseJsonBody(request, updateRsvpSchema);
  const updated = await rsvpsService.updateRsvp(actor, rsvpId, input);
  return ok(updated, 200);
});
