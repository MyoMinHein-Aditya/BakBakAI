import { ok, withApiHandler } from "@/shared/api/api-response";
import { validateInput } from "@/shared/validation/validation";
import { requireAuth } from "@/modules/auth";
import { createCallsService, listCallsQuerySchema } from "@/modules/calls";

const callsService = createCallsService();

export const GET = withApiHandler(async (request) => {
  const actor = await requireAuth(request);
  const searchParams = request.nextUrl.searchParams;

  const query = validateInput(listCallsQuerySchema, {
    campaignId: searchParams.get("campaignId") ?? undefined,
    eventId: searchParams.get("eventId") ?? undefined,
    status: searchParams.get("status") ?? undefined,
    page: searchParams.get("page") ?? undefined,
    limit: searchParams.get("limit") ?? undefined,
  });

  const { items, meta } = await callsService.listCalls(actor, query);
  return ok(items, 200, { ...meta });
});
