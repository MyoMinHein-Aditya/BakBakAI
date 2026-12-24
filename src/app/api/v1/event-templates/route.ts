import { ok, withApiHandler } from "@/shared/api/api-response";
import { requireAuth } from "@/modules/auth";
import { EVENT_TEMPLATE_DEFINITIONS } from "@/modules/event-templates";

export const GET = withApiHandler(async (request) => {
  await requireAuth(request);
  return ok(EVENT_TEMPLATE_DEFINITIONS);
});
