import { ok, withApiHandler } from "@/shared/api/api-response";
import { requireAuth } from "@/modules/auth";
import { createReportsService } from "@/modules/reports";

const reportsService = createReportsService();

export const GET = withApiHandler(async (request) => {
  const actor = await requireAuth(request);
  const overview = await reportsService.getDashboardOverview(actor);
  return ok(overview, 200);
});
