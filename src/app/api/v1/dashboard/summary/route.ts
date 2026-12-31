import { ok, withApiHandler } from "@/lib/api-response";
import { requireAuth } from "@/modules/auth";
import { createReportsService } from "@/modules/reports";

const reportsService = createReportsService();

export const GET = withApiHandler(async (request) => {
  const actor = await requireAuth(request);
  const summary = await reportsService.getDashboardSummary(actor);
  return ok(summary, 200);
});
