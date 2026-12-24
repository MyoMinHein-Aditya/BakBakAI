import { ok, withApiHandler } from "@/shared/api/api-response";
import { requireAuth } from "@/modules/auth";
import { getCustomerBillingOverview } from "@/modules/billing/billing.service";

export const GET = withApiHandler(async (request) => {
  const actor = await requireAuth(request);
  const eventId = request.nextUrl.searchParams.get("eventId")?.trim() || undefined;
  const overview = await getCustomerBillingOverview(actor, eventId ? { eventId } : undefined);
  return ok(overview, 200);
});
