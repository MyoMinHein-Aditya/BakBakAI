import { ok, withApiHandler } from "@/shared/api/api-response";
import { validateInput } from "@/shared/validation/validation";
import { requireAuth } from "@/modules/auth";
import { createRsvpsService, listRsvpsQuerySchema } from "@/modules/rsvps";

const rsvpsService = createRsvpsService();

export const GET = withApiHandler(async (request) => {
  const actor = await requireAuth(request);
  const searchParams = request.nextUrl.searchParams;

  const query = validateInput(listRsvpsQuerySchema, {
    eventId: searchParams.get("eventId") ?? undefined,
    status: searchParams.get("status") ?? undefined,
    needsManualReview: searchParams.get("needsManualReview") ?? undefined,
    page: searchParams.get("page") ?? undefined,
    limit: searchParams.get("limit") ?? undefined,
  });

  const { items, meta } = await rsvpsService.listRsvps(actor, query);
  return ok(items, 200, { ...meta });
});
