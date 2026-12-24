import { ok, withApiHandler } from "@/shared/api/api-response";
import { validateInput } from "@/shared/validation/validation";
import { requireAuth } from "@/modules/auth";
import { createCallsService, listCallsQuerySchema } from "@/modules/calls";

const callsService = createCallsService();

export const GET = withApiHandler<{ campaignId: string }>(async (request, context) => {
  const actor = await requireAuth(request);
  const { campaignId } = await context.params;

  const searchParams = request.nextUrl.searchParams;
  const query = validateInput(listCallsQuerySchema, {
    eventId: searchParams.get("eventId") ?? undefined,
    status: searchParams.get("status") ?? undefined,
    page: searchParams.get("page") ?? undefined,
    limit: searchParams.get("limit") ?? undefined,
  });

  const { items, meta } = await callsService.listCampaignCalls(actor, campaignId, query);
  return ok(items, 200, { ...meta });
});
