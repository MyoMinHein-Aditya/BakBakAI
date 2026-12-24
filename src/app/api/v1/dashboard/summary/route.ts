import { ok, withApiHandler } from "@/shared/api/api-response";
import { requireAuth } from "@/modules/auth";
import { createReportsService } from "@/modules/reports";

const reportsService = createReportsService();

export const GET = withApiHandler(async (request) => {
  const actor = await requireAuth(request);
  const eventId = request.nextUrl.searchParams.get("eventId")?.trim() || undefined;
  const summary = await reportsService.getDashboardSummary(actor, eventId);
  return ok(summary, 200);
});
